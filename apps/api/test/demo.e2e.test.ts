import "reflect-metadata";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { hash as argon2Hash } from "@node-rs/argon2";
import { Secret, TOTP } from "otpauth";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { ARGON2_PARAMS } from "../src/auth/password.service.js";
import { TOTP_PARAMS } from "../src/auth/mfa.service.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e krok 10: konto demo (`is_demo`) zablokowane dla zmiany hasła, włączenia/wyłączenia 2FA
 * i wylogowania wszędzie – współdzielone konto nie może zepsuć sobie dostępu innym testerom.
 * Konto zakładane bezpośrednio w bazie przez `auth.admin_seed_demo_tenant` (ta sama funkcja,
 * którą używa `pnpm db:seed-demo`), żeby nie duplikować logiki tworzenia.
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-demo";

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
function setCookies(res: request.Response): string[] {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  return h === undefined ? [] : Array.isArray(h) ? h : [h];
}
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

interface Account {
  email: string;
  session: string;
}

/** Rejestruje normalne (NIE-demo) konto przez API – do testów regresji. */
async function registerAccount(local: string): Promise<Account> {
  const email = `${local}-${RUN}@x.pl`;
  const res = await post("/auth/register", {
    companyName: `Firma ${local}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email,
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { email, session: cookie(res, "cf_session") ?? "" };
}

/** Konto demo – zakładane w bazie, potem zalogowane przez API (jak zrobiłby to tester). */
async function demoAccount(suffix: string): Promise<Account> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const email = `demo-${suffix}-${RUN}@x.pl`;
  const passwordHash = await argon2Hash(PASSWORD, ARGON2_PARAMS);
  await admin.query("select auth.admin_seed_demo_tenant($1, $2, $3, $4, $5, $6, $7, $8)", [
    tenantId,
    "Demo testowa",
    userId,
    email,
    "Zespół Demo",
    passwordHash,
    "2026-11-12-robocza",
    "2026-11-12-robocza",
  ]);
  const res = await post("/auth/login", { email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { email, session: cookie(res, "cf_session") ?? "" };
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

describe("konto demo – zablokowane akcje", () => {
  it("zmiana hasła → 403 auth.demo_locked; hasło bez zmian", async () => {
    const demo = await demoAccount("000000000001");
    const res = await post(
      "/auth/password/change",
      { currentPassword: PASSWORD, newPassword: "zupelnie-inne-haslo-123" },
      demo.session,
    );
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.demo_locked" });

    const again = await post("/auth/login", { email: demo.email, password: PASSWORD });
    expect(again.status).toBe(200);
  });

  it("włączenie 2FA → 403 auth.demo_locked", async () => {
    const demo = await demoAccount("000000000002");
    const res = await post("/auth/mfa/enable", { code: "000000" }, demo.session);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.demo_locked" });
  });

  it("wyłączenie 2FA → 403 auth.demo_locked (nawet gdy kod byłby poprawny)", async () => {
    const demo = await demoAccount("000000000003");
    const res = await post(
      "/auth/mfa/disable",
      { password: PASSWORD, code: "000000" },
      demo.session,
    );
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.demo_locked" });
  });

  it("wyloguj wszędzie → 403 auth.demo_locked; sesja zostaje aktywna", async () => {
    const demo = await demoAccount("000000000004");
    const res = await post("/auth/logout-all", {}, demo.session);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.demo_locked" });

    const me = await http().get("/auth/me").set("Cookie", demo.session);
    expect(me.status).toBe(200);
  });

  it("logowanie i wylogowanie (pojedyncze) działają normalnie na koncie demo", async () => {
    const demo = await demoAccount("000000000005");
    const res = await post("/auth/logout", {}, demo.session);
    expect(res.status).toBe(204);
  });
});

describe("regresja: zwykłe (NIE-demo) konto nie jest zablokowane", () => {
  it("zmiana hasła, włączenie 2FA, wyloguj wszędzie – działają jak dotąd", async () => {
    const a = await registerAccount("nie-demo");
    const change = await post(
      "/auth/password/change",
      { currentPassword: PASSWORD, newPassword: "zupelnie-inne-haslo-456" },
      a.session,
    );
    expect(change.status).toBe(204);
    const newSession = cookie(change, "cf_session") ?? "";

    const setup = await post("/auth/mfa/setup", {}, newSession);
    expect(setup.status).toBe(200);
    const { secret } = setup.body as { secret: string };
    const enable = await post("/auth/mfa/enable", { code: totp(secret) }, newSession);
    expect(enable.status).toBe(200);

    const logoutAll = await post("/auth/logout-all", {}, newSession);
    expect(logoutAll.status).toBe(204);
  });
});
