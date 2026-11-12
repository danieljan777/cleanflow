import "reflect-metadata";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { Secret, TOTP, URI } from "otpauth";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { MFA_LIMIT, RECOVERY_CODES_COUNT, TOTP_PARAMS } from "../src/auth/mfa.service.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e: włączanie i wyłączanie 2FA, kody zapasowe, ochrona przed powtórzeniem kodu.
 * Jednorazowa baza + Valkey z własnym prefiksem. Wymaga `docker compose up -d`.
 */
const RUN = randomBytes(4).toString("hex");
const addr = (local: string) => `${local}@r${RUN}.test.local`;
const PASSWORD = "dlugie-haslo-2fa";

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
const me = (cookie: string) => http().get("/auth/me").set("Cookie", cookie);

async function register(local: string) {
  const res = await post("/auth/register", {
    companyName: `Firma ${local}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email: addr(local),
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const h = res.headers["set-cookie"] as string[] | undefined;
  const cookie = (h ?? []).find((s) => s.startsWith("cf_session="))?.split(";")[0] ?? "";
  return { cookie, userId: (res.body as { user: { id: string } }).user.id };
}

/** Kod TOTP dla sekretu w danej chwili (domyślnie teraz; offset w oknach po 30 s). */
const totp = (secret: string, windows = 0) =>
  TOTP.generate({
    secret: Secret.fromBase32(secret),
    ...TOTP_PARAMS,
    timestamp: Date.now() + windows * 30_000,
  });

async function setup(cookie: string): Promise<string> {
  const res = await post("/auth/mfa/setup", {}, cookie);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { secret: string }).secret;
}

/** Konto z włączonym 2FA. Zwraca sekret i kody zapasowe. */
async function withMfa(local: string) {
  const u = await register(local);
  const secret = await setup(u.cookie);
  // kod z poprzedniego okna – kolejne testy mogą użyć bieżącego (ochrona przed powtórzeniem)
  const res = await post("/auth/mfa/enable", { code: totp(secret, -1) }, u.cookie);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { ...u, secret, codes: (res.body as { recoveryCodes: string[] }).recoveryCodes };
}

beforeAll(async () => {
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

describe("POST /auth/mfa/setup", () => {
  it("zwraca poprawny adres otpauth:// (CleanFlow, e-mail, SHA1, 6 cyfr, 30 s) i sekret 160 bitów", async () => {
    const { cookie } = await register("setup");
    const res = await post("/auth/mfa/setup", {}, cookie);
    expect(res.status).toBe(200);
    const { otpauthUri, secret } = res.body as { otpauthUri: string; secret: string };
    const parsed = URI.parse(otpauthUri);
    expect(parsed).toBeInstanceOf(TOTP);
    expect(parsed).toMatchObject({
      issuer: "CleanFlow",
      label: addr("setup"),
      algorithm: "SHA1",
      digits: 6,
    });
    expect((parsed as TOTP).period).toBe(30);
    expect(parsed.secret.base32).toBe(secret);
    expect(Secret.fromBase32(secret).bytes.length).toBe(20);
  });

  it("niedokończona konfiguracja nie włącza 2FA; w Valkey sekret jest zaszyfrowany", async () => {
    const { cookie, userId } = await register("niedokonczone");
    const secret = await setup(cookie);
    expect((await me(cookie)).body).toMatchObject({ mfa: { enabled: false } });
    const stored = await vk.valkey.client.get(`${config.VALKEY_KEY_PREFIX}mfa_setup:${userId}`);
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain(secret);
  });

  it("bez sesji → 401", async () => {
    expect((await post("/auth/mfa/setup", {})).status).toBe(401);
  });
});

describe("POST /auth/mfa/enable", () => {
  it("zły kod → 400; dobry → 10 kodów zapasowych, /me: włączone", async () => {
    const { cookie } = await register("wlacz");
    const secret = await setup(cookie);
    const bad = await post("/auth/mfa/enable", { code: "000000" }, cookie);
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ code: "auth.mfa_code_invalid" });

    const res = await post("/auth/mfa/enable", { code: totp(secret) }, cookie);
    expect(res.status).toBe(200);
    const { recoveryCodes } = res.body as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(RECOVERY_CODES_COUNT);
    expect((await me(cookie)).body).toMatchObject({
      mfa: { enabled: true, recoveryCodesLeft: RECOVERY_CODES_COUNT },
    });
  });

  it("w bazie nie ma jawnego sekretu ani jawnych kodów zapasowych", async () => {
    const { userId, secret, codes } = await withMfa("baza");
    const m = await admin.query<{ secret_enc: string }>(
      "select secret_enc from auth.user_mfa where user_id = $1",
      [userId],
    );
    expect(m.rows[0]?.secret_enc).toMatch(/^v1:/);
    expect(m.rows[0]?.secret_enc).not.toContain(secret);
    const decoded = (m.rows[0]?.secret_enc ?? "")
      .split(":")
      .map((p) => Buffer.from(p, "base64url").toString("latin1"))
      .join("");
    expect(decoded).not.toContain(secret);
    const r = await admin.query<{ code_hash: Buffer }>(
      "select code_hash from auth.mfa_recovery_codes where user_id = $1",
      [userId],
    );
    const dump = r.rows.map((x) => x.code_hash.toString("latin1")).join("");
    for (const c of codes) {
      expect(dump).not.toContain(c);
      expect(dump).not.toContain(c.replace("-", ""));
    }
  });

  it("bez wcześniejszego setup → 400 auth.mfa_setup_expired", async () => {
    const { cookie } = await register("bez-setup");
    const res = await post("/auth/mfa/enable", { code: "123456" }, cookie);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "auth.mfa_setup_expired" });
  });

  it("ponowny setup przy włączonym 2FA → 409", async () => {
    const { cookie } = await withMfa("ponownie");
    const res = await post("/auth/mfa/setup", {}, cookie);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "auth.mfa_already_enabled" });
  });

  it(`${String(MFA_LIMIT.limit + 1)}. błędny kod → 429 z Retry-After`, async () => {
    const { cookie } = await register("zgaduje");
    await setup(cookie);
    for (let i = 0; i < MFA_LIMIT.limit; i++) {
      expect((await post("/auth/mfa/enable", { code: "000000" }, cookie)).status).toBe(400);
    }
    const res = await post("/auth/mfa/enable", { code: "000000" }, cookie);
    expect(res.status).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });
});

describe("kody jednorazowe (recovery-codes jako operacja wymagająca kodu)", () => {
  it("ten sam kod TOTP nie działa drugi raz", async () => {
    const { cookie, secret } = await withMfa("powtorka");
    const code = totp(secret);
    expect((await post("/auth/mfa/recovery-codes", { code }, cookie)).status).toBe(200);
    const again = await post("/auth/mfa/recovery-codes", { code }, cookie);
    expect(again.status).toBe(400);
    expect(again.body).toEqual({ code: "auth.mfa_code_invalid" });
  });

  it("kod użyty do włączenia nie działa później", async () => {
    const { cookie } = await register("kod-wlaczenia");
    const secret = await setup(cookie);
    const code = totp(secret);
    expect((await post("/auth/mfa/enable", { code }, cookie)).status).toBe(200);
    expect((await post("/auth/mfa/recovery-codes", { code }, cookie)).status).toBe(400);
  });

  it("kod zapasowy jest przyjmowany (wielkość liter i myślnik bez znaczenia); po użyciu komplet jest wymieniany", async () => {
    // Jednorazowość samego kodu sprawdza test bazy (packages/db/test/mfa.test.ts), a przez API –
    // logowanie kodem zapasowym w kroku 7c-2b. Tu oba sposoby użycia wymieniają/usuwają komplet.
    const { cookie, codes } = await withMfa("zapasowy");
    const first = codes[0] ?? "";
    const typed = first.toLowerCase().replace("-", " ");
    const res = await post("/auth/mfa/recovery-codes", { code: typed }, cookie);
    expect(res.status).toBe(200);
    expect((await post("/auth/mfa/recovery-codes", { code: first }, cookie)).status).toBe(400);
  });

  it("nowy komplet unieważnia stare kody zapasowe", async () => {
    const { cookie, codes, secret } = await withMfa("nowy-komplet");
    const res = await post("/auth/mfa/recovery-codes", { code: totp(secret) }, cookie);
    const fresh = (res.body as { recoveryCodes: string[] }).recoveryCodes;
    expect(fresh).toHaveLength(RECOVERY_CODES_COUNT);
    expect((await post("/auth/mfa/recovery-codes", { code: codes[1] ?? "" }, cookie)).status).toBe(
      400,
    );
    expect((await post("/auth/mfa/recovery-codes", { code: fresh[1] ?? "" }, cookie)).status).toBe(
      200,
    );
  });

  it("kod zapasowy innej osoby nie działa", async () => {
    const a = await withMfa("osoba-a");
    const b = await withMfa("osoba-b");
    expect(
      (await post("/auth/mfa/recovery-codes", { code: b.codes[0] ?? "" }, a.cookie)).status,
    ).toBe(400);
  });
});

describe("POST /auth/mfa/disable", () => {
  it("wymaga hasła ORAZ kodu; po wyłączeniu sekret i kody znikają", async () => {
    const { cookie, secret, userId } = await withMfa("wylacz");
    const noPass = await post(
      "/auth/mfa/disable",
      { password: "zle-haslo", code: totp(secret) },
      cookie,
    );
    expect(noPass.status).toBe(401);
    expect(noPass.body).toEqual({ code: "auth.invalid_credentials" });
    const noCode = await post("/auth/mfa/disable", { password: PASSWORD, code: "000000" }, cookie);
    expect(noCode.status).toBe(400);
    expect((await me(cookie)).body).toMatchObject({ mfa: { enabled: true } });

    const ok = await post("/auth/mfa/disable", { password: PASSWORD, code: totp(secret) }, cookie);
    expect(ok.status).toBe(204);
    expect((await me(cookie)).body).toMatchObject({
      mfa: { enabled: false, recoveryCodesLeft: 0 },
    });
    const left = await admin.query("select 1 from auth.user_mfa where user_id = $1", [userId]);
    expect(left.rowCount).toBe(0);
  });

  it("zgubiony telefon: wyłączenie kodem zapasowym", async () => {
    const { cookie, codes } = await withMfa("zgubiony");
    const res = await post(
      "/auth/mfa/disable",
      { password: PASSWORD, code: codes[0] ?? "" },
      cookie,
    );
    expect(res.status).toBe(204);
  });

  it("przy wyłączonym 2FA → 409 auth.mfa_not_enabled", async () => {
    const { cookie } = await register("nie-ma-2fa");
    const res = await post("/auth/mfa/disable", { password: PASSWORD, code: "123456" }, cookie);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "auth.mfa_not_enabled" });
  });

  it("walidacja: brak pól → 400 z kodami", async () => {
    const { cookie } = await register("walidacja");
    const res = await post("/auth/mfa/disable", {}, cookie);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { password: "password_required", code: "mfa_code_required" },
    });
  });
});
