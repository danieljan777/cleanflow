import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { Controller, Get, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { LEGAL_DOCUMENTS } from "@cleanflow/shared";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { LIMITS } from "../src/auth/auth.service.js";
import { PasswordService } from "../src/auth/password.service.js";
import { SessionStore } from "../src/auth/session.store.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * Test e2e logowania – jednorazowa baza (pełny układ ról) + Valkey z własnym prefiksem.
 * Wymaga `docker compose up -d`.
 */

/** Endpoint BEZ @Public() – sprawdza, że guard jest globalny i domyślnie blokuje. */
@Controller("probe")
class ProbeController {
  @Get()
  get() {
    return { ok: true };
  }
}

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let admin: pg.Pool;
let ORIGIN: string;
const PASSWORD = "bardzo-dlugie-haslo";

async function startApp(cfg: AppConfig): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(cfg)],
    controllers: [ProbeController],
  }).compile();
  const instance = moduleRef.createNestApplication({ logger: false });
  await instance.init();
  return instance;
}

const http = (a: INestApplication = app) => request(a.getHttpServer() as Server);

const post = (path: string, body: object, cookie?: string, a?: INestApplication) => {
  const r = http(a).post(path).set("Origin", ORIGIN);
  if (cookie) r.set("Cookie", cookie);
  return r.send(body);
};

const me = (cookie: string) => http().get("/auth/me").set("Cookie", cookie);

function setCookies(res: request.Response): string[] {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  return h === undefined ? [] : Array.isArray(h) ? h : [h];
}

/** "cf_session=<token>" z nagłówka Set-Cookie odpowiedzi. */
function cookieOf(res: request.Response): string {
  const c = setCookies(res).find((s) => s.startsWith("cf_session="));
  if (!c) throw new Error(`brak ciasteczka sesji (status ${String(res.status)})`);
  return c.split(";")[0] ?? "";
}

const tokenOf = (cookie: string) => cookie.slice(cookie.indexOf("=") + 1);

const registration = (email: string, extra: object = {}) => ({
  companyName: `Firma ${email}`,
  acceptTerms: true,
  fullName: "Jan Kowalski",
  email,
  password: PASSWORD,
  ...extra,
});

async function registerUser(email: string, extra: object = {}) {
  const res = await post("/auth/register", registration(email, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    res,
    cookie: cookieOf(res),
    body: res.body as { user: { id: string }; tenant: { id: string } },
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  vk = await createTestValkey();
  config = { ...vk.config, POSTGRES_DB: testDb.name };
  ORIGIN = config.WEB_ORIGINS[0] ?? "";
  admin = new pg.Pool(testDb.admin);
  app = await startApp(config);
}, 60_000);

afterAll(async () => {
  await app.close();
  await admin.end();
  await vk.cleanup();
  await testDb.drop();
});

beforeEach(async () => {
  // Liczniki prób są wspólne dla całego pliku (to samo IP) – każdy test zaczyna od zera.
  const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}rl:*`);
  if (keys.length) await vk.valkey.client.del(...keys);
});

describe("POST /auth/register", () => {
  it("tworzy firmę i właściciela, ustawia bezpieczne ciasteczko, sesja działa", async () => {
    const res = await post(
      "/auth/register",
      registration("  Wlasciciel@Example.PL ", { companyName: "  Lśniący Dom " }),
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      user: { email: "wlasciciel@example.pl", fullName: "Jan Kowalski", locale: "pl" },
      tenant: { name: "Lśniący Dom", role: "owner" },
    });

    const raw = setCookies(res).find((c) => c.startsWith("cf_session=")) ?? "";
    expect(raw).toMatch(/; HttpOnly/);
    expect(raw).toMatch(/; SameSite=Lax/);
    expect(raw).toMatch(/; Path=\//);
    expect(raw).toMatch(/; Max-Age=2592000/);
    expect(raw).not.toMatch(/; Secure/);

    const m = await me(cookieOf(res));
    expect(m.status).toBe(200);
    expect(m.body).toEqual(res.body);
  });

  it("bez akceptacji regulaminu → 400; z akceptacją → w bazie aktualne wersje obu dokumentów", async () => {
    const without = await post("/auth/register", {
      ...registration("zgoda@x.pl"),
      acceptTerms: false,
    });
    expect(without.status).toBe(400);
    expect(without.body).toEqual({
      code: "validation.failed",
      fields: { acceptTerms: "terms_required" },
    });

    const { body } = await registerUser("zgoda@x.pl");
    const { rows } = await admin.query<{ document: string; version: string }>(
      "select document, version from auth.terms_acceptances where user_id = $1 order by document",
      [body.user.id],
    );
    expect(rows).toEqual([
      { document: "privacy", version: LEGAL_DOCUMENTS.privacy.version },
      { document: "terms", version: LEGAL_DOCUMENTS.terms.version },
    ]);
  });

  it("błędne dane → 400 z kodami pól (bez polskich zdań)", async () => {
    const res = await post(
      "/auth/register",
      registration("a@b.pl", { password: "krotkie", nip: "123" }),
    );
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { password: "password_too_short", nip: "nip_invalid" },
    });
  });

  it("zajęty e-mail (inna wielkość liter) → 409 auth.email_taken; zajęty NIP → 409 tenant.nip_taken", async () => {
    await registerUser("zajety@x.pl", { nip: "5260250274" });
    const email = await post("/auth/register", registration("ZAJETY@x.pl"));
    expect(email.status).toBe(409);
    expect(email.body).toEqual({ code: "auth.email_taken" });
    const nip = await post("/auth/register", registration("inny@x.pl", { nip: "526-025-02-74" }));
    expect(nip.status).toBe(409);
    expect(nip.body).toEqual({ code: "tenant.nip_taken" });
  });

  it(`limit rejestracji: ${String(LIMITS.registerPerIp.limit)} na IP, potem 429`, async () => {
    for (let i = 0; i < LIMITS.registerPerIp.limit; i++) {
      await post("/auth/register", registration(`masowa${String(i)}@x.pl`));
    }
    const res = await post("/auth/register", registration("jedenasta@x.pl"));
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ code: "auth.too_many_attempts" });
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("podrabianie X-Forwarded-For NIE omija limitu na IP (API nie ufa temu nagłówkowi)", async () => {
    // Rewrite Next.js przepuszcza nagłówek klienta bez zmian – gdyby API mu ufało
    // (trust proxy), każda próba z innym „adresem” omijałaby limit. Zaufanie do proxy
    // włączamy dopiero przy wdrożeniu, gdy reverse proxy NADPISUJE ten nagłówek.
    for (let i = 0; i <= LIMITS.registerPerIp.limit; i++) {
      const res = await http()
        .post("/auth/register")
        .set("Origin", ORIGIN)
        .set("X-Forwarded-For", `10.0.${String(i)}.1`)
        .send(registration(`xff${String(i)}@x.pl`));
      expect(res.status).toBe(i < LIMITS.registerPerIp.limit ? 201 : 429);
    }
  });
});

describe("POST /auth/login", () => {
  it("poprawne dane → 200 i NOWY token (także gdy klient przysłał istniejący)", async () => {
    const { cookie: old } = await registerUser("login@x.pl");
    const res = await post("/auth/login", { email: "LOGIN@x.pl", password: PASSWORD }, old);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { email: "login@x.pl" }, tenant: { role: "owner" } });
    const fresh = cookieOf(res);
    expect(tokenOf(fresh)).not.toBe(tokenOf(old));
    expect((await me(fresh)).status).toBe(200);
  });

  it("nieznany e-mail i złe hasło → identyczna odpowiedź 401", async () => {
    await registerUser("istnieje@x.pl");
    const wrongPass = await post("/auth/login", {
      email: "istnieje@x.pl",
      password: "zle-haslo-123456",
    });
    const unknown = await post("/auth/login", {
      email: "nie-istnieje@x.pl",
      password: "zle-haslo-123456",
    });
    expect(wrongPass.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrongPass.body).toEqual({ code: "auth.invalid_credentials" });
    expect(unknown.body).toEqual(wrongPass.body);
    expect(setCookies(wrongPass)).toEqual([]);
  });

  it("5 błędnych prób → 6. (nawet z poprawnym hasłem) 429 z Retry-After; inny e-mail działa", async () => {
    await registerUser("atak@x.pl");
    await registerUser("sasiad@x.pl");
    for (let i = 0; i < LIMITS.loginPerEmailIp.limit; i++) {
      const r = await post("/auth/login", { email: "atak@x.pl", password: "zgaduje-haslo" });
      expect(r.status).toBe(401);
    }
    const blocked = await post("/auth/login", { email: "atak@x.pl", password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ code: "auth.too_many_attempts" });
    const retry = Number(blocked.headers["retry-after"]);
    expect(retry).toBeGreaterThan(LIMITS.loginPerEmailIp.windowS - 30);
    expect(retry).toBeLessThanOrEqual(LIMITS.loginPerEmailIp.windowS);

    const other = await post("/auth/login", { email: "sasiad@x.pl", password: PASSWORD });
    expect(other.status).toBe(200);
  });

  it("udane logowanie zeruje licznik dla e-maila", async () => {
    await registerUser("zapominalski@x.pl");
    const attempt = (password: string) =>
      post("/auth/login", { email: "zapominalski@x.pl", password });
    for (let i = 0; i < LIMITS.loginPerEmailIp.limit - 1; i++) await attempt("pomylka-hasla");
    expect((await attempt(PASSWORD)).status).toBe(200);
    for (let i = 0; i < LIMITS.loginPerEmailIp.limit - 1; i++) {
      expect((await attempt("pomylka-hasla")).status).toBe(401);
    }
  });

  it(`limit na IP: ${String(LIMITS.loginPerIp.limit)} prób na różne e-maile, potem 429`, async () => {
    for (let i = 0; i < LIMITS.loginPerIp.limit; i++) {
      const r = await post("/auth/login", {
        email: `skan${String(i)}@x.pl`,
        password: "cokolwiek",
      });
      expect(r.status).toBe(401);
    }
    const res = await post("/auth/login", { email: "kolejny@x.pl", password: "cokolwiek" });
    expect(res.status).toBe(429);
  });

  it("osoba bez żadnego członkostwa → 403 auth.no_active_membership", async () => {
    const { body } = await registerUser("zwolniony@x.pl");
    await admin.query("delete from memberships where user_id = $1", [body.user.id]);
    const res = await post("/auth/login", { email: "zwolniony@x.pl", password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.no_active_membership" });
  });
});

describe("sesja i AuthGuard", () => {
  it("bez ciasteczka lub z fałszywym tokenem → 401 auth.unauthenticated", async () => {
    const none = await http().get("/auth/me");
    expect(none.status).toBe(401);
    expect(none.body).toEqual({ code: "auth.unauthenticated" });
    expect((await me(`cf_session=${"A".repeat(43)}`)).status).toBe(401);
    expect((await me("cf_session=%E0%A4%A")).status).toBe(401);
  });

  it("guard jest globalny: endpoint bez @Public() wymaga sesji", async () => {
    expect((await http().get("/probe")).status).toBe(401);
    const { cookie } = await registerUser("probe@x.pl");
    const res = await http().get("/probe").set("Cookie", cookie);
    expect(res.status).toBe(200);
  });

  it("/health pozostaje publiczny", async () => {
    expect((await http().get("/health")).status).toBe(200);
  });

  it("logout → 204, ciasteczko wyczyszczone, stary token nie działa", async () => {
    const { cookie } = await registerUser("wyloguj@x.pl");
    const res = await post("/auth/logout", {}, cookie);
    expect(res.status).toBe(204);
    expect(setCookies(res).join()).toMatch(/cf_session=;.*Expires=Thu, 01 Jan 1970/);
    expect((await me(cookie)).status).toBe(401);
  });

  it("usunięcie z firmy natychmiast unieważnia sesję (i kasuje ją w Valkey)", async () => {
    const { cookie, body } = await registerUser("pracownik@x.pl");
    expect((await me(cookie)).status).toBe(200);
    await admin.query("delete from memberships where user_id = $1", [body.user.id]);
    expect((await me(cookie)).status).toBe(401);
    const key = `${config.VALKEY_KEY_PREFIX}session:${SessionStore.hashToken(tokenOf(cookie))}`;
    expect(await vk.valkey.client.exists(key)).toBe(0);
  });
});

describe("wiele firm: POST /auth/switch-tenant", () => {
  let a: string;
  let b: string;
  let obca: string;
  let cookie: string;

  beforeAll(async () => {
    a = (await registerUser("szef-a@x.pl", { companyName: "A Sprzątanie" })).body.tenant.id;
    b = (await registerUser("szef-b@x.pl", { companyName: "B Sprzątanie" })).body.tenant.id;
    obca = (await registerUser("szef-c@x.pl", { companyName: "C Sprzątanie" })).body.tenant.id;

    const id = randomUUID();
    await admin.query(
      `insert into users (id, email, full_name) values ($1, 'ksiegowa@x.pl', 'Ewa')`,
      [id],
    );
    await admin.query(
      `insert into memberships (tenant_id, user_id, role) values ($1, $3, 'accountant'), ($2, $3, 'accountant')`,
      [a, b, id],
    );
    await admin.query(
      `insert into auth.user_credentials (user_id, password_hash) values ($1, $2)`,
      [id, await new PasswordService().hash(PASSWORD)],
    );
    const res = await post("/auth/login", { email: "ksiegowa@x.pl", password: PASSWORD });
    expect(res.status).toBe(200);
    cookie = cookieOf(res);
  });

  it("księgowa widzi obie swoje firmy; domyślnie pierwszą alfabetycznie", async () => {
    const res = await me(cookie);
    expect(res.body).toMatchObject({
      tenant: { id: a, name: "A Sprzątanie", role: "accountant" },
      tenants: [
        { id: a, name: "A Sprzątanie", role: "accountant" },
        { id: b, name: "B Sprzątanie", role: "accountant" },
      ],
    });
  });

  it("przełączenie na drugą swoją firmę → 200, /me pokazuje nową firmę", async () => {
    const res = await post("/auth/switch-tenant", { tenantId: b }, cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tenant: { id: b, name: "B Sprzątanie" } });
    expect((await me(cookie)).body).toMatchObject({ tenant: { id: b } });
  });

  it("przełączenie na obcą firmę → 403 auth.not_a_member, aktywna firma bez zmian", async () => {
    const before = ((await me(cookie)).body as { tenant: { id: string } }).tenant.id;
    const res = await post("/auth/switch-tenant", { tenantId: obca }, cookie);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.not_a_member" });
    expect((await me(cookie)).body).toMatchObject({ tenant: { id: before } });
  });

  it("nieprawidłowy identyfikator → 400; bez sesji → 401", async () => {
    const bad = await post("/auth/switch-tenant", { tenantId: "nie-uuid" }, cookie);
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({
      code: "validation.failed",
      fields: { tenantId: "tenant_id_invalid" },
    });
    expect((await post("/auth/switch-tenant", { tenantId: a })).status).toBe(401);
  });
});

describe("ochrona przed CSRF (nagłówek Origin)", () => {
  it("logowanie bez Origin lub z obcym Origin → 403 auth.invalid_origin", async () => {
    await registerUser("csrf@x.pl");
    const body = { email: "csrf@x.pl", password: PASSWORD };
    const none = await http().post("/auth/login").send(body);
    expect(none.status).toBe(403);
    expect(none.body).toEqual({ code: "auth.invalid_origin" });
    const evil = await http().post("/auth/login").set("Origin", "https://zla-strona.pl").send(body);
    expect(evil.status).toBe(403);
    // podobna domena też nie przechodzi
    const lookalike = await http()
      .post("/auth/login")
      .set("Origin", `${ORIGIN}.zla-strona.pl`)
      .send(body);
    expect(lookalike.status).toBe(403);
  });

  it("wylogowanie z obcej strony nie działa – sesja pozostaje ważna", async () => {
    const { cookie } = await registerUser("csrf2@x.pl");
    const res = await http()
      .post("/auth/logout")
      .set("Origin", "https://zla-strona.pl")
      .set("Cookie", cookie)
      .send({});
    expect(res.status).toBe(403);
    expect((await me(cookie)).status).toBe(200);
  });

  it("odczyt (GET) nie wymaga Origin", async () => {
    const { cookie } = await registerUser("csrf3@x.pl");
    const res = await http()
      .get("/auth/me")
      .set("Origin", "https://zla-strona.pl")
      .set("Cookie", cookie);
    expect(res.status).toBe(200);
  });
});

describe("produkcyjne ciasteczko (SESSION_COOKIE_SECURE=true)", () => {
  it("nazwa __Host-cf_session z atrybutem Secure; guard czyta tę nazwę", async () => {
    const secureApp = await startApp({ ...config, SESSION_COOKIE_SECURE: true });
    try {
      const res = await post("/auth/register", registration("https@x.pl"), undefined, secureApp);
      expect(res.status).toBe(201);
      const raw = setCookies(res).find((c) => c.startsWith("__Host-cf_session=")) ?? "";
      expect(raw).toMatch(/; Secure/);
      expect(raw).not.toMatch(/; Domain=/i);
      const cookie = raw.split(";")[0] ?? "";
      expect((await http(secureApp).get("/auth/me").set("Cookie", cookie)).status).toBe(200);
      // zwykła nazwa nie jest akceptowana przez aplikację w trybie Secure
      const plain = `cf_session=${tokenOf(cookie)}`;
      expect((await http(secureApp).get("/auth/me").set("Cookie", plain)).status).toBe(401);
    } finally {
      await secureApp.close();
    }
  });
});
