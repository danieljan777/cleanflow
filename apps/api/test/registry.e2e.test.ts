import "reflect-metadata";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { type CompanyLookup, isValidNip } from "@cleanflow/shared";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e kroku 9a: dane firmy po NIP z rejestru MF. Zamiast prawdziwego MF – lokalny, fałszywy serwer
 * HTTP o kształcie odpowiedzi ze specyfikacji 1.6.2 (CI nie może zależeć od cudzej usługi i jej limitu
 * 100 zapytań dziennie). Budżet dzienny i limit na firmę są ustawione nisko (6 i 4), żeby dało się je
 * wyczerpać w teście.
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-rejestru";
const DAILY_BUDGET = 6;
const TENANT_LIMIT = 4;

interface Upstream {
  status: number;
  body?: unknown;
  raw?: string;
  delayMs?: number;
}
interface Hit {
  nip: string;
  date: string | null;
}

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let admin: pg.Pool;
let fake: Server;
let ORIGIN: string;
const cleanups: (() => Promise<unknown>)[] = [];

let hits: Hit[] = [];
let respond: (nip: string) => Upstream = (nip) => found(nip);

const http = () => request(app.getHttpServer() as Server);

/** Poprawny NIP (suma kontrolna) z 9 cyfr podstawy – pozwala wyczerpać budżet na wielu różnych NIP-ach. */
function nipFrom(base9: number): string {
  const digits = String(base9).padStart(9, "0").split("").map(Number);
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const check = digits.reduce((s, d, i) => s + d * (weights[i] ?? 0), 0) % 11;
  return check === 10 ? nipFrom(base9 + 1) : `${digits.join("")}${String(check)}`;
}
const nips = Array.from({ length: 12 }, (_, i) => nipFrom(526_000_001 + i * 17));

const PESEL = "44051401359";
const ACCOUNT = "61109010140000071219812874";
const subject = (nip: string) => ({
  name: `Firma ${nip} Sp. z o.o.`,
  nip,
  statusVat: "Czynny",
  regon: "123456785",
  pesel: PESEL,
  krs: "0000012345",
  residenceAddress: null,
  workingAddress: "ul. Testowa 1, 00-001 Warszawa",
  representatives: [{ firstName: "Jan", lastName: "Kowalski", pesel: PESEL, nip: null }],
  authorizedClerks: [],
  partners: [],
  accountNumbers: [ACCOUNT],
  hasVirtualAccounts: false,
});
const envelope = (s: unknown) => ({
  result: { subject: s, requestDateTime: "22-11-2026 12:00:00", requestId: "test-1" },
});
const found = (nip: string): Upstream => ({ status: 200, body: envelope(subject(nip)) });
const notFound: Upstream = { status: 200, body: envelope(null) };

function cookie(res: request.Response, name: string): string | undefined {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  const all = h === undefined ? [] : Array.isArray(h) ? h : [h];
  return all.find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))?.split(";")[0];
}

async function registerAccount(local: string): Promise<string> {
  const res = await http()
    .post("/auth/register")
    .set("Origin", ORIGIN)
    .send({
      companyName: `Firma ${local} ${RUN}`,
      acceptTerms: true,
      fullName: "Ola Nowak",
      email: `${local}-${RUN}@x.pl`,
      password: PASSWORD,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return cookie(res, "cf_session") ?? "";
}

const lookup = (session: string, nip: string) =>
  http()
    .get(`/registry/nip/${encodeURIComponent(nip)}`)
    .set("Origin", ORIGIN)
    .set("Cookie", session);

beforeAll(async () => {
  fake = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const nip = url.pathname.split("/").pop() ?? "";
    hits.push({ nip, date: url.searchParams.get("date") });
    const r = respond(nip);
    setTimeout(() => {
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(r.raw ?? (r.body === undefined ? "" : JSON.stringify(r.body)));
    }, r.delayMs ?? 0);
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => fake.close(resolve)));
  const port = (fake.address() as AddressInfo).port;

  testDb = await createTestDatabase();
  cleanups.push(() => testDb.drop());
  vk = await createTestValkey();
  cleanups.push(() => vk.cleanup());
  config = {
    ...vk.config,
    POSTGRES_DB: testDb.name,
    MF_VAT_API_URL: `http://127.0.0.1:${String(port)}/api`,
    MF_VAT_DAILY_BUDGET: DAILY_BUDGET,
    REGISTRY_TENANT_LIMIT_PER_HOUR: TENANT_LIMIT,
    MF_VAT_TIMEOUT_MS: 800,
  };
  ORIGIN = config.WEB_ORIGINS[0] ?? "";
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  cleanups.push(() => app.close());
  await app.init();
  admin = new pg.Pool(testDb.admin);
  cleanups.push(() => admin.end());
}, 60_000);

afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

/** Liczniki (limiter) i cache rejestru – czyszczone przed każdym testem i między przypadkami w pętli. */
async function clearRegistryState(): Promise<void> {
  for (const pattern of ["rl:*", "registry:*"]) {
    const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}${pattern}`);
    if (keys.length) await vk.valkey.client.del(...keys);
  }
}

beforeEach(async () => {
  hits = [];
  respond = (nip) => found(nip);
  await clearRegistryState();
});

it("generator NIP-ów w teście daje poprawne numery", () => {
  for (const n of nips) expect(isValidNip(n), n).toBe(true);
});

describe("GET /registry/nip/:nip – dane firmy", () => {
  it("zwraca ujednolicone dane; PESEL, rachunki i osoby nie opuszczają adaptera", async () => {
    const session = await registerAccount("dane");
    const nip = nips[0] ?? "";
    const res = await lookup(session, nip);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { fetchedAt, ...data } = res.body as CompanyLookup;
    expect(data).toEqual({
      nip,
      name: `Firma ${nip} Sp. z o.o.`,
      statusVat: "Czynny",
      regon: "123456785",
      krs: "0000012345",
      residenceAddress: null,
      workingAddress: "ul. Testowa 1, 00-001 Warszawa",
      source: "mf-wl",
    });
    expect(Number.isNaN(Date.parse(fetchedAt))).toBe(false);
    const json = JSON.stringify(res.body);
    for (const secret of [PESEL, ACCOUNT, "Kowalski"]) expect(json).not.toContain(secret);

    // Zapytanie do MF: poprawna ścieżka i dzień (czas warszawski) w parametrze `date`.
    expect(hits).toHaveLength(1);
    expect(hits[0]?.nip).toBe(nip);
    expect(hits[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("drugie zapytanie o ten sam NIP (także zapisany z separatorami) idzie z cache, bez ruchu do MF", async () => {
    const session = await registerAccount("cache");
    const nip = nips[1] ?? "";
    const first = await lookup(session, nip);
    expect(first.status).toBe(200);
    const spaced = `PL ${nip.slice(0, 3)}-${nip.slice(3, 6)}-${nip.slice(6, 8)}-${nip.slice(8)}`;
    const second = await lookup(session, spaced);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body); // ten sam fetchedAt = dane z cache
    expect(hits).toHaveLength(1);
  });

  it("NIP, którego rejestr nie zna (200 z subject = null) → 404 i zapamiętane", async () => {
    const session = await registerAccount("brak");
    respond = () => notFound;
    const nip = nips[2] ?? "";
    const res = await lookup(session, nip);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "registry.not_found" });
    expect((await lookup(session, nip)).status).toBe(404);
    expect(hits).toHaveLength(1);
  });

  it("zły NIP (suma kontrolna, długość, litery) → 400 nip_invalid, bez ruchu do MF", async () => {
    const session = await registerAccount("zly-nip");
    for (const bad of ["1234567890", "123", "abcdefghij", "5260250275"]) {
      const res = await lookup(session, bad);
      expect(res.status, bad).toBe(400);
      expect(res.body).toEqual({ code: "validation.failed", fields: { nip: "nip_invalid" } });
    }
    expect(hits).toHaveLength(0);
  });

  it("bez sesji → 401", async () => {
    const res = await http().get(`/registry/nip/${nips[0] ?? ""}`);
    expect(res.status).toBe(401);
    expect(hits).toHaveLength(0);
  });

  it("konto demo → 403 registry.demo_unavailable, bez ruchu do MF (publiczne hasło nie może zjadać limitu)", async () => {
    const session = await registerAccount("demo");
    await admin.query("update tenants set is_demo = true where name = $1", [`Firma demo ${RUN}`]);
    const res = await lookup(session, nips[3] ?? "");
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "registry.demo_unavailable" });
    expect(hits).toHaveLength(0);
  });
});

describe("limity i awarie rejestru", () => {
  it("limit po stronie MF (HTTP 429) → 429 z Retry-After; bezpiecznik: dalsze NIP-y bez ruchu do MF", async () => {
    const session = await registerAccount("mf-429");
    respond = () => ({ status: 429, body: { message: "za dużo" } });
    const res = await lookup(session, nips[0] ?? "");
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ code: "registry.rate_limited" });
    const retry = Number(res.headers["retry-after"]);
    expect(retry).toBeGreaterThanOrEqual(60);
    expect(retry).toBeLessThanOrEqual(86_400);
    expect(hits).toHaveLength(1);

    // Bezpiecznik do północy: kolejny, inny NIP – i inna firma – nie pytają już MF.
    respond = (nip) => found(nip);
    expect((await lookup(session, nips[1] ?? "")).status).toBe(429);
    const other = await registerAccount("mf-429-inna");
    expect((await lookup(other, nips[2] ?? "")).status).toBe(429);
    expect(hits).toHaveLength(1);
  });

  it("limit MF zgłoszony jako HTTP 400 z komunikatem o limicie → też 429 registry.rate_limited", async () => {
    const session = await registerAccount("mf-400-limit");
    respond = () => ({
      status: 400,
      body: { code: "WL-190", message: "Limit dla tego adresu IP został wyczerpany." },
    });
    const res = await lookup(session, nips[0] ?? "");
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ code: "registry.rate_limited" });
  });

  it("awarie MF (500, inny błąd 400, nie-JSON, zła struktura, timeout) → 503 i brak cache", async () => {
    const cases: [string, Upstream][] = [
      ["500", { status: 500, body: { message: "błąd" } }],
      ["400 inny", { status: 400, body: { code: "WL-101", message: "Nieprawidłowy NIP." } }],
      ["nie-JSON", { status: 200, raw: "<html>konserwacja</html>" }],
      ["zła struktura", { status: 200, body: { result: { subject: { nip: "x" } } } }],
      ["timeout", { status: 200, body: envelope(null), delayMs: 1_500 }],
    ];
    for (const [label, upstream] of cases) {
      const session = await registerAccount(`awaria-${label.replace(/\W/g, "")}`);
      respond = () => upstream;
      const nip = nips[4] ?? "";
      const res = await lookup(session, nip);
      expect(res.status, label).toBe(503);
      expect(res.body, label).toEqual({ code: "registry.unavailable" });
      // Awaria nie trafia do cache: po naprawie ta sama firma dostaje dane.
      respond = (n) => found(n);
      expect((await lookup(session, nip)).status, `${label} po naprawie`).toBe(200);
      // Każdy przypadek ma własny budżet (budżet dobowy w teście jest mały).
      await clearRegistryState();
    }
  });

  it(`limit na firmę (${String(TENANT_LIMIT)} zapytań z chybionym cache na godzinę); inna firma nie jest dotknięta`, async () => {
    const session = await registerAccount("limit-firmy");
    for (const nip of nips.slice(0, TENANT_LIMIT)) {
      expect((await lookup(session, nip)).status, nip).toBe(200);
    }
    const over = await lookup(session, nips[TENANT_LIMIT] ?? "");
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ code: "registry.rate_limited" });
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
    expect(hits).toHaveLength(TENANT_LIMIT);

    // Trafienia z cache nie zużywają limitu firmy.
    expect((await lookup(session, nips[0] ?? "")).status).toBe(200);
    // Inna firma, ten sam NIP: dane z cache (bez ruchu do MF), a nowy NIP przechodzi.
    const other = await registerAccount("limit-firmy-inna");
    expect((await lookup(other, nips[TENANT_LIMIT] ?? "")).status).toBe(200);
    expect(hits).toHaveLength(TENANT_LIMIT + 1);
  });

  it(`dzienny budżet całej aplikacji (${String(DAILY_BUDGET)}) → 429 bez ruchu do MF`, async () => {
    const a = await registerAccount("budzet-a");
    const b = await registerAccount("budzet-b");
    for (const nip of nips.slice(0, TENANT_LIMIT)) expect((await lookup(a, nip)).status).toBe(200);
    for (const nip of nips.slice(TENANT_LIMIT, DAILY_BUDGET)) {
      expect((await lookup(b, nip)).status, nip).toBe(200);
    }
    expect(hits).toHaveLength(DAILY_BUDGET);

    const over = await lookup(b, nips[DAILY_BUDGET] ?? "");
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ code: "registry.rate_limited" });
    expect(hits).toHaveLength(DAILY_BUDGET); // budżet wyczerpany – MF nie jest już pytany
  });
});
