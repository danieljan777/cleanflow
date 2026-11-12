import "reflect-metadata";
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { hash as argon2Hash } from "@node-rs/argon2";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { LIMITS, RESET_TOKEN_TTL_MIN } from "../src/auth/auth.service.js";
import type { AppConfig } from "../src/config/config.js";
import { pl } from "../src/mail/messages.js";
import { deleteMailsMatching, mailsTo, mailText, waitForMails } from "./mailpit.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e: reset i zmiana hasła, wylogowanie ze wszystkich urządzeń, przeliczanie skrótu.
 * Jednorazowa baza + Valkey z własnym prefiksem + prawdziwy Mailpit. Wymaga `docker compose up -d`.
 */
const RUN = randomBytes(4).toString("hex");
const addr = (local: string) => `${local}@r${RUN}.test.local`;
const OLD = "stare-dlugie-haslo";
const NEW = "nowe-dlugie-haslo-2";

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let admin: pg.Pool;
let ORIGIN: string;
/** Sprzątanie rejestrowane w miarę tworzenia zasobów – działa też, gdy beforeAll przerwie się w połowie. */
const cleanups: (() => Promise<unknown>)[] = [];

const http = () => request(app.getHttpServer() as Server);
const post = (path: string, body: object, cookie?: string) => {
  const r = http().post(path).set("Origin", ORIGIN);
  if (cookie) r.set("Cookie", cookie);
  return r.send(body);
};
const me = (cookie: string) => http().get("/auth/me").set("Cookie", cookie);

function cookieOf(res: request.Response): string {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  const all = h === undefined ? [] : Array.isArray(h) ? h : [h];
  const c = all.find((s) => s.startsWith("cf_session=") && !s.startsWith("cf_session=;"));
  if (!c) throw new Error(`brak ciasteczka sesji (status ${String(res.status)})`);
  return c.split(";")[0] ?? "";
}

async function register(email: string) {
  const res = await post("/auth/register", {
    companyName: `Firma ${email}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email,
    password: OLD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { cookie: cookieOf(res), userId: (res.body as { user: { id: string } }).user.id };
}

async function login(email: string, password: string) {
  return post("/auth/login", { email, password });
}

/** Token z linku w e-mailu (po `#token=`), plus pełny link. */
async function tokenFromMail(id: string): Promise<{ token: string; url: string }> {
  const text = await mailText(id);
  const m = /(\S+#token=([A-Za-z0-9_-]{43}))/.exec(text);
  if (!m?.[1] || !m[2]) throw new Error(`Brak linku z tokenem w e-mailu:\n${text}`);
  return { url: m[1], token: m[2] };
}

const forgot = (email: string) => post("/auth/password/forgot", { email });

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

describe("POST /auth/password/forgot", () => {
  it("istniejące i nieznane konto → ta sama odpowiedź 202; e-mail tylko do istniejącego", async () => {
    const email = addr("istnieje");
    await register(email);
    const unknown = await forgot(addr("nieznany"));
    const known = await forgot(email);
    expect(unknown.status).toBe(202);
    expect(known.status).toBe(202);
    expect(unknown.body).toEqual(known.body);

    const [mail] = await waitForMails(email);
    expect(mail?.Subject).toBe(pl.passwordReset.subject);
    expect(await mailsTo(addr("nieznany"))).toEqual([]);
  });

  it("link prowadzi do aplikacji z tokenem we fragmencie (#); w bazie tylko SHA-256 tokenu", async () => {
    const email = addr("link");
    const { userId } = await register(email);
    await forgot(email);
    const [mail] = await waitForMails(email);
    const { url, token } = await tokenFromMail(mail?.ID ?? "");
    expect(url).toBe(`${config.WEB_APP_URL}/ustaw-haslo#token=${token}`);
    expect(await mailText(mail?.ID ?? "")).toContain(`${String(RESET_TOKEN_TTL_MIN)} minut`);

    const { rows } = await admin.query<{ token_hash: Buffer }>(
      "select token_hash from auth.password_reset_tokens where user_id = $1",
      [userId],
    );
    expect(rows[0]?.token_hash.equals(createHash("sha256").update(token).digest())).toBe(true);
  });

  it(`limit na e-mail: ${String(LIMITS.forgotPerEmail.limit)} wiadomości na godzinę, kolejne żądania też dostają 202`, async () => {
    const email = addr("spam");
    await register(email);
    for (let i = 0; i <= LIMITS.forgotPerEmail.limit; i++) {
      expect((await forgot(email)).status).toBe(202);
    }
    await waitForMails(email, LIMITS.forgotPerEmail.limit);
    await sleep(500); // czas na ewentualną nadmiarową wysyłkę
    expect(await mailsTo(email)).toHaveLength(LIMITS.forgotPerEmail.limit);
  });

  it(`limit na IP: ${String(LIMITS.forgotPerIp.limit)} żądań na godzinę, potem 429`, async () => {
    for (let i = 0; i < LIMITS.forgotPerIp.limit; i++) {
      expect((await forgot(addr(`skan${String(i)}`))).status).toBe(202);
    }
    const res = await forgot(addr("skan-ostatni"));
    expect(res.status).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });
});

describe("POST /auth/password/reset", () => {
  it("ustawia nowe hasło i wylogowuje WSZYSTKIE urządzenia", async () => {
    const email = addr("reset");
    const { cookie: deviceA } = await register(email);
    const deviceB = cookieOf(await login(email, OLD));
    await forgot(email);
    const [mail] = await waitForMails(email);
    const { token } = await tokenFromMail(mail?.ID ?? "");

    const res = await post("/auth/password/reset", { token, password: NEW });
    expect(res.status).toBe(204);
    expect((await me(deviceA)).status).toBe(401);
    expect((await me(deviceB)).status).toBe(401);
    expect((await login(email, OLD)).status).toBe(401);
    expect((await login(email, NEW)).status).toBe(200);
  });

  it("token działa tylko raz", async () => {
    const email = addr("raz");
    await register(email);
    await forgot(email);
    const [mail] = await waitForMails(email);
    const { token } = await tokenFromMail(mail?.ID ?? "");
    expect((await post("/auth/password/reset", { token, password: NEW })).status).toBe(204);
    const again = await post("/auth/password/reset", { token, password: "trzecie-dlugie-haslo" });
    expect(again.status).toBe(400);
    expect(again.body).toEqual({ code: "auth.reset_token_invalid" });
    expect((await login(email, NEW)).status).toBe(200);
  });

  it("nowsze żądanie unieważnia starszy link", async () => {
    const email = addr("dwa-linki");
    await register(email);
    await forgot(email);
    await waitForMails(email, 1);
    await forgot(email);
    const mails = await waitForMails(email, 2);
    // Mailpit zwraca od najnowszej
    const newer = await tokenFromMail(mails[0]?.ID ?? "");
    const older = await tokenFromMail(mails[1]?.ID ?? "");
    expect((await post("/auth/password/reset", { token: older.token, password: NEW })).status).toBe(
      400,
    );
    expect((await post("/auth/password/reset", { token: newer.token, password: NEW })).status).toBe(
      204,
    );
  });

  it("wygasły token → 400, hasło bez zmian", async () => {
    const email = addr("wygasly");
    const { userId } = await register(email);
    await forgot(email);
    const [mail] = await waitForMails(email);
    const { token } = await tokenFromMail(mail?.ID ?? "");
    await admin.query(
      `update auth.password_reset_tokens
       set created_at = now() - interval '2 hours', expires_at = now() - interval '1 second'
       where user_id = $1`,
      [userId],
    );
    expect((await post("/auth/password/reset", { token, password: NEW })).status).toBe(400);
    expect((await login(email, OLD)).status).toBe(200);
  });

  it("walidacja: zły format tokenu i za krótkie hasło → 400 z kodami pól", async () => {
    const res = await post("/auth/password/reset", { token: "krotki", password: "krotkie" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { token: "reset_token_invalid", password: "password_too_short" },
    });
  });
});

describe("POST /auth/password/change", () => {
  it("złe obecne hasło → 401, nic się nie zmienia", async () => {
    const email = addr("zmiana-zle");
    const { cookie } = await register(email);
    const res = await post(
      "/auth/password/change",
      { currentPassword: "nie-to-haslo", newPassword: NEW },
      cookie,
    );
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ code: "auth.invalid_credentials" });
    expect((await me(cookie)).status).toBe(200);
    expect((await login(email, OLD)).status).toBe(200);
  });

  it("zmienia hasło: inne urządzenia wylogowane, bieżące dostaje nowy token, e-mail z powiadomieniem", async () => {
    const email = addr("zmiana");
    const { cookie: deviceA } = await register(email);
    const deviceB = cookieOf(await login(email, OLD));

    const res = await post(
      "/auth/password/change",
      { currentPassword: OLD, newPassword: NEW },
      deviceA,
    );
    expect(res.status).toBe(204);
    const fresh = cookieOf(res);
    expect(fresh).not.toBe(deviceA);
    expect((await me(fresh)).status).toBe(200);
    expect((await me(deviceA)).status).toBe(401);
    expect((await me(deviceB)).status).toBe(401);
    expect((await login(email, NEW)).status).toBe(200);

    const [mail] = await waitForMails(email);
    expect(mail?.Subject).toBe(pl.passwordChanged.subject);
    expect(await mailText(mail?.ID ?? "")).toContain(`${config.WEB_APP_URL}/nie-pamietam-hasla`);
  });

  it("bez sesji → 401", async () => {
    const res = await post("/auth/password/change", { currentPassword: OLD, newPassword: NEW });
    expect(res.status).toBe(401);
  });
});

describe("POST /auth/logout-all", () => {
  it("wylogowuje wszystkie urządzenia osoby, cudzych nie rusza", async () => {
    const email = addr("wszedzie");
    const { cookie: deviceA } = await register(email);
    const deviceB = cookieOf(await login(email, OLD));
    const { cookie: someoneElse } = await register(addr("ktos-inny"));

    expect((await post("/auth/logout-all", {}, deviceA)).status).toBe(204);
    expect((await me(deviceA)).status).toBe(401);
    expect((await me(deviceB)).status).toBe(401);
    expect((await me(someoneElse)).status).toBe(200);
  });
});

describe("przeliczanie skrótu hasła po logowaniu", () => {
  it("skrót ze słabszymi parametrami Argon2 zostaje zastąpiony aktualnym", async () => {
    const email = addr("stary-skrot");
    const { userId } = await register(email);
    const weak = await argon2Hash(OLD, { memoryCost: 4096, timeCost: 1, parallelism: 1 });
    await admin.query("update auth.user_credentials set password_hash = $2 where user_id = $1", [
      userId,
      weak,
    ]);

    expect((await login(email, OLD)).status).toBe(200);
    const { rows } = await admin.query<{ password_hash: string }>(
      "select password_hash from auth.user_credentials where user_id = $1",
      [userId],
    );
    expect(rows[0]?.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect((await login(email, OLD)).status).toBe(200);
  });
});
