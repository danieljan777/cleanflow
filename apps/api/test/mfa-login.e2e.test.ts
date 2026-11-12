import "reflect-metadata";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { Controller, Get, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { Secret, TOTP } from "otpauth";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { MFA_CHALLENGE_ATTEMPTS, MFA_CHALLENGE_TTL_S } from "../src/auth/mfa.challenge.js";
import { MFA_LOGIN_LIMIT, TOTP_PARAMS } from "../src/auth/mfa.service.js";
import type { AppConfig } from "../src/config/config.js";
import { deleteMailsMatching, mailText, waitForMails } from "./mailpit.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e 7c-2b: drugi etap logowania (2FA) i obowiązek 2FA dla właściciela (wariant a).
 * Jednorazowa baza + Valkey z własnym prefiksem + Mailpit. Wymaga `docker compose up -d`.
 */

/** Zwykły endpoint (bez @AllowWithoutMfa) – na nim sprawdzamy blokadę po terminie. */
@Controller("probe")
class ProbeController {
  @Get()
  get() {
    return { ok: true };
  }
}

const RUN = randomBytes(4).toString("hex");
const addr = (local: string) => `${local}@r${RUN}.test.local`;
const PASSWORD = "dlugie-haslo-logowanie";
const DAY = 86_400_000;

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let admin: pg.Pool;
let ORIGIN: string;
const cleanups: (() => Promise<unknown>)[] = [];

const http = () => request(app.getHttpServer() as Server);
const post = (path: string, body: object, cookie?: string) => {
  const r = http().post(path).set("Origin", ORIGIN);
  if (cookie) r.set("Cookie", cookie);
  return r.send(body);
};
const get = (path: string, cookie: string) => http().get(path).set("Cookie", cookie);

function setCookies(res: request.Response): string[] {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  return h === undefined ? [] : Array.isArray(h) ? h : [h];
}
/** "nazwa=wartość" ustawionego (nie czyszczonego) ciasteczka albo undefined. */
function cookie(res: request.Response, name: string): string | undefined {
  return setCookies(res)
    .find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))
    ?.split(";")[0];
}

const totp = (secret: string, windows = 0) =>
  TOTP.generate({
    secret: Secret.fromBase32(secret),
    ...TOTP_PARAMS,
    timestamp: Date.now() + windows * 30_000,
  });

async function register(local: string) {
  const res = await post("/auth/register", {
    companyName: `Firma ${local}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email: addr(local),
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const body = res.body as { user: { id: string }; tenant: { id: string } };
  return {
    email: addr(local),
    session: cookie(res, "cf_session") ?? "",
    userId: body.user.id,
    tenantId: body.tenant.id,
  };
}

/** Konto z włączonym 2FA (kod z okna -1, by bieżący był wolny do logowania). */
async function withMfa(local: string) {
  const u = await register(local);
  const s = await post("/auth/mfa/setup", {}, u.session);
  const secret = (s.body as { secret: string }).secret;
  const e = await post("/auth/mfa/enable", { code: totp(secret, -1) }, u.session);
  expect(e.status, JSON.stringify(e.body)).toBe(200);
  return { ...u, secret, codes: (e.body as { recoveryCodes: string[] }).recoveryCodes };
}

/** Pierwszy etap: hasło → ciasteczko wyzwania cf_mfa. */
async function challengeFor(email: string): Promise<string> {
  const res = await post("/auth/login", { email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body).toEqual({ mfaRequired: true });
  const c = cookie(res, "cf_mfa");
  if (!c) throw new Error("brak ciasteczka cf_mfa");
  return c;
}

const verify = (challenge: string, code: string) => post("/auth/mfa/verify", { code }, challenge);

/** Przesuwa „początek bycia właścicielem” o podaną liczbę dni wstecz. */
const ownerSinceDaysAgo = (userId: string, days: number) =>
  admin.query(
    `update memberships set created_at = now() - make_interval(days => $2) where user_id = $1`,
    [userId, days],
  );

beforeAll(async () => {
  cleanups.push(() => deleteMailsMatching(`to:r${RUN}.test.local`));
  testDb = await createTestDatabase();
  cleanups.push(() => testDb.drop());
  vk = await createTestValkey();
  cleanups.push(() => vk.cleanup());
  config = { ...vk.config, POSTGRES_DB: testDb.name };
  ORIGIN = config.WEB_ORIGINS[0] ?? "";
  admin = new pg.Pool(testDb.admin);
  cleanups.push(() => admin.end());
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
    controllers: [ProbeController],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  cleanups.push(() => app.close());
  await app.init();
}, 60_000);

afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

beforeEach(async () => {
  const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}rl:*`);
  if (keys.length) await vk.valkey.client.del(...keys);
});

describe("logowanie z 2FA – pierwszy etap (hasło)", () => {
  it("bez 2FA: logowanie jak dotąd – od razu sesja", async () => {
    const u = await register("bez-2fa");
    const res = await post("/auth/login", { email: u.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { email: u.email } });
    expect(cookie(res, "cf_session")).toBeDefined();
    expect(cookie(res, "cf_mfa")).toBeUndefined();
  });

  it("z 2FA: { mfaRequired: true }, BRAK sesji, krótkie ciasteczko cf_mfa (HttpOnly, 5 min)", async () => {
    const u = await withMfa("pierwszy-etap");
    const res = await post("/auth/login", { email: u.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mfaRequired: true });
    expect(cookie(res, "cf_session")).toBeUndefined();
    const raw = setCookies(res).find((c) => c.startsWith("cf_mfa=")) ?? "";
    expect(raw).toMatch(/; HttpOnly/);
    expect(raw).toMatch(/; SameSite=Lax/);
    expect(raw).toMatch(new RegExp(`; Max-Age=${String(MFA_CHALLENGE_TTL_S)}`));
  });

  it("samo ciasteczko wyzwania nie daje dostępu do niczego (to nie sesja)", async () => {
    const u = await withMfa("nie-sesja");
    const challenge = await challengeFor(u.email);
    expect((await get("/auth/me", challenge)).status).toBe(401);
    // nawet podane pod nazwą ciasteczka sesji
    const asSession = `cf_session=${challenge.slice("cf_mfa=".length)}`;
    expect((await get("/auth/me", asSession)).status).toBe(401);
  });

  it("złe hasło przy włączonym 2FA → 401 jak zawsze (2FA nie zdradza, że hasło było blisko)", async () => {
    const u = await withMfa("zle-haslo");
    const res = await post("/auth/login", { email: u.email, password: "zle-haslo-123" });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ code: "auth.invalid_credentials" });
    expect(cookie(res, "cf_mfa")).toBeUndefined();
  });
});

describe("POST /auth/mfa/verify – drugi etap", () => {
  it("poprawny kod → sesja; ciasteczko wyzwania wyczyszczone; /me działa", async () => {
    const u = await withMfa("drugi-etap");
    const challenge = await challengeFor(u.email);
    const res = await verify(challenge, totp(u.secret));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ user: { email: u.email }, mfa: { enabled: true } });
    const session = cookie(res, "cf_session");
    expect(session).toBeDefined();
    expect(setCookies(res).join()).toMatch(/cf_mfa=;.*Expires=Thu, 01 Jan 1970/);
    expect((await get("/auth/me", session ?? "")).status).toBe(200);
  });

  it("wyzwanie jest jednorazowe – po udanym logowaniu nie da drugiej sesji", async () => {
    const u = await withMfa("jednorazowe");
    const challenge = await challengeFor(u.email);
    expect((await verify(challenge, totp(u.secret))).status).toBe(200);
    const again = await verify(challenge, u.codes[0] ?? "");
    expect(again.status).toBe(401);
    expect(again.body).toEqual({ code: "auth.mfa_challenge_expired" });
  });

  it("zły kod → 400, ale wyzwanie trwa – poprawny kod potem działa", async () => {
    const u = await withMfa("pomylka");
    const challenge = await challengeFor(u.email);
    const bad = await verify(challenge, "000000");
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ code: "auth.mfa_code_invalid" });
    expect((await verify(challenge, totp(u.secret))).status).toBe(200);
  });

  it("ten sam kod TOTP nie zaloguje drugi raz (np. podejrzany przez ramię)", async () => {
    const u = await withMfa("podejrzany");
    const code = totp(u.secret);
    expect((await verify(await challengeFor(u.email), code)).status).toBe(200);
    const second = await verify(await challengeFor(u.email), code);
    expect(second.status).toBe(400);
  });

  it("kod zapasowy loguje, ale tylko raz (zaległy test jednorazowości z 7c-2a)", async () => {
    const u = await withMfa("zapasowy-login");
    const code = u.codes[3] ?? "";
    const first = await verify(await challengeFor(u.email), code);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ mfa: { recoveryCodesLeft: 9 } });
    expect((await verify(await challengeFor(u.email), code)).status).toBe(400);
  });

  it(`${String(MFA_CHALLENGE_ATTEMPTS)} błędnych kodów → wyzwanie unieważnione, nawet poprawny kod nie pomoże`, async () => {
    const u = await withMfa("wyczerpane");
    const challenge = await challengeFor(u.email);
    for (let i = 0; i < MFA_CHALLENGE_ATTEMPTS; i++) {
      expect((await verify(challenge, "000000")).status).toBe(400);
    }
    const res = await verify(challenge, totp(u.secret));
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ code: "auth.mfa_challenge_expired" });
  });

  it(`limit na osobę: ${String(MFA_LOGIN_LIMIT.limit)} błędnych kodów w kolejnych wyzwaniach → 429`, async () => {
    const u = await withMfa("limit-osoby");
    let tries = 0;
    while (tries < MFA_LOGIN_LIMIT.limit) {
      const challenge = await challengeFor(u.email);
      for (let i = 0; i < MFA_CHALLENGE_ATTEMPTS && tries < MFA_LOGIN_LIMIT.limit; i++, tries++) {
        expect((await verify(challenge, "000000")).status).toBe(400);
      }
    }
    const res = await verify(await challengeFor(u.email), totp(u.secret));
    expect(res.status).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("wygasłe wyzwanie lub jego brak → 401 auth.mfa_challenge_expired", async () => {
    const u = await withMfa("wygasle");
    const challenge = await challengeFor(u.email);
    const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}mfa_challenge:*`);
    await vk.valkey.client.del(...keys);
    expect((await verify(challenge, totp(u.secret))).status).toBe(401);
    const none = await post("/auth/mfa/verify", { code: "123456" });
    expect(none.status).toBe(401);
    expect(none.body).toEqual({ code: "auth.mfa_challenge_expired" });
  });

  it("w Valkey nie ma surowego tokenu wyzwania", async () => {
    const u = await withMfa("skrot-wyzwania");
    const challenge = await challengeFor(u.email);
    const token = challenge.slice("cf_mfa=".length);
    const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}*`);
    expect(keys.join("\n")).not.toContain(token);
  });

  it("reset hasła NIE wyłącza 2FA – przejęta skrzynka e-mail nie wystarczy", async () => {
    const u = await withMfa("reset-zostawia-2fa");
    await post("/auth/password/forgot", { email: u.email });
    const [mail] = await waitForMails(u.email);
    const token = /#token=([A-Za-z0-9_-]{43})/.exec(await mailText(mail?.ID ?? ""))?.[1] ?? "";
    const NEW = "zupelnie-nowe-haslo";
    expect((await post("/auth/password/reset", { token, password: NEW })).status).toBe(204);
    const res = await post("/auth/login", { email: u.email, password: NEW });
    expect(res.body).toEqual({ mfaRequired: true });
    expect(cookie(res, "cf_session")).toBeUndefined();
  });
});

describe("obowiązek 2FA dla właściciela (wariant a)", () => {
  it("nowy właściciel: required, termin za 14 dni, dostęp pełny", async () => {
    const u = await register("nowy-wlasciciel");
    const me = await get("/auth/me", u.session);
    const mfa = (me.body as { mfa: { required: boolean; deadline: string; blocked: boolean } }).mfa;
    expect(mfa).toMatchObject({ enabled: false, required: true, blocked: false });
    const days = (new Date(mfa.deadline).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(config.MFA_OWNER_GRACE_DAYS);
    expect((await get("/probe", u.session)).status).toBe(200);
  });

  it("po terminie bez 2FA: zwykłe endpointy → 403, /me i konfiguracja 2FA działają; po włączeniu – pełny dostęp", async () => {
    const u = await register("po-terminie");
    await ownerSinceDaysAgo(u.userId, config.MFA_OWNER_GRACE_DAYS + 1);

    const blocked = await get("/probe", u.session);
    expect(blocked.status).toBe(403);
    expect(blocked.body).toEqual({ code: "auth.mfa_setup_required" });
    expect((await post("/auth/switch-tenant", { tenantId: u.tenantId }, u.session)).status).toBe(
      403,
    );
    const me = await get("/auth/me", u.session);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ mfa: { required: true, blocked: true } });

    const s = await post("/auth/mfa/setup", {}, u.session);
    expect(s.status).toBe(200);
    const secret = (s.body as { secret: string }).secret;
    expect((await post("/auth/mfa/enable", { code: totp(secret) }, u.session)).status).toBe(200);
    expect((await get("/probe", u.session)).status).toBe(200);
  });

  it("po terminie można się wylogować", async () => {
    const u = await register("po-terminie-wyloguj");
    await ownerSinceDaysAgo(u.userId, config.MFA_OWNER_GRACE_DAYS + 1);
    expect((await post("/auth/logout", {}, u.session)).status).toBe(204);
  });

  it("dzień przed terminem – jeszcze bez blokady", async () => {
    const u = await register("przed-terminem");
    await ownerSinceDaysAgo(u.userId, config.MFA_OWNER_GRACE_DAYS - 1);
    expect((await get("/probe", u.session)).status).toBe(200);
  });

  it("właściciel firmy demo jest zwolniony", async () => {
    const u = await register("demo");
    await admin.query("update tenants set is_demo = true where id = $1", [u.tenantId]);
    await ownerSinceDaysAgo(u.userId, 60);
    expect((await get("/auth/me", u.session)).body).toMatchObject({
      mfa: { required: false, deadline: null, blocked: false },
    });
    expect((await get("/probe", u.session)).status).toBe(200);
  });

  it("inne role (np. księgowa) – 2FA nieobowiązkowe", async () => {
    const owner = await register("szef-ksiegowej");
    const k = await register("ksiegowa");
    // księgowa przestaje być właścicielką swojej firmy, zostaje księgową u szefa
    await admin.query("delete from memberships where user_id = $1", [k.userId]);
    await admin.query(
      `insert into memberships (tenant_id, user_id, role, created_at)
       values ($1, $2, 'accountant', now() - interval '60 days')`,
      [owner.tenantId, k.userId],
    );
    const login = await post("/auth/login", { email: k.email, password: PASSWORD });
    const session = cookie(login, "cf_session") ?? "";
    expect((await get("/auth/me", session)).body).toMatchObject({
      mfa: { required: false, blocked: false },
    });
    expect((await get("/probe", session)).status).toBe(200);
  });
});
