import "reflect-metadata";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e krok 1 (Etap 2 – CRM): klienci i obiekty. CRUD podstawowy + izolacja firm (RLS),
 * sprawdzona także z poziomu API (nie tylko bazy w `packages/db/test/clients.test.ts`).
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-crm";

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let admin: pg.Pool;
let ORIGIN: string;
const cleanups: (() => Promise<unknown>)[] = [];

const http = () => request(app.getHttpServer() as Server);
const authed = (method: "get" | "post" | "patch" | "delete", path: string, cookie: string) =>
  http()[method](path).set("Origin", ORIGIN).set("Cookie", cookie);
const post = (path: string, cookie: string, body?: object) => {
  const r = authed("post", path, cookie);
  return body ? r.send(body) : r.send({});
};
const patch = (path: string, cookie: string, body: object) =>
  authed("patch", path, cookie).send(body);

function setCookies(res: request.Response): string[] {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  return h === undefined ? [] : Array.isArray(h) ? h : [h];
}
function cookie(res: request.Response, name: string): string | undefined {
  return setCookies(res)
    .find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))
    ?.split(";")[0];
}

async function registerAccount(local: string): Promise<string> {
  const res = await post("/auth/register", "", {
    companyName: `Firma ${local}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email: `${local}-${RUN}@x.pl`,
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return cookie(res, "cf_session") ?? "";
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

describe("CRUD klientów", () => {
  it("tworzy klienta indywidualnego i go odczytuje z pustą listą obiektów", async () => {
    const session = await registerAccount("ind");
    const created = await post("/clients", session, { kind: "individual", name: "Jan Testowy" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;

    const got = await authed("get", `/clients/${id}`, session);
    expect(got.body).toMatchObject({ id, kind: "individual", name: "Jan Testowy", sites: [] });
  });

  it("tworzy klienta firmowego z NIP (normalizowanym) i go wylicza", async () => {
    const session = await registerAccount("firma");
    const created = await post("/clients", session, {
      kind: "company",
      name: "ACME sp. z o.o.",
      nip: "123-456-32-18",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ nip: "1234563218" });

    const list = await authed("get", "/clients", session);
    expect(list.status).toBe(200);
    expect((list.body as { name: string }[]).map((c) => c.name)).toContain("ACME sp. z o.o.");
  });

  it("aktualizuje klienta", async () => {
    const session = await registerAccount("edycja");
    const created = await post("/clients", session, { kind: "individual", name: "Przed" });
    const id = (created.body as { id: string }).id;
    const updated = await patch(`/clients/${id}`, session, { kind: "individual", name: "Po" });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ name: "Po" });
  });

  it("usuwa klienta – potem 404", async () => {
    const session = await registerAccount("usun");
    const created = await post("/clients", session, { kind: "individual", name: "Do usunięcia" });
    const id = (created.body as { id: string }).id;
    expect((await authed("delete", `/clients/${id}`, session)).status).toBe(204);
    expect((await authed("get", `/clients/${id}`, session)).status).toBe(404);
  });

  it("walidacja: klient indywidualny z NIP → 400 z polem", async () => {
    const session = await registerAccount("walidacja");
    const res = await post("/clients", session, {
      kind: "individual",
      name: "X",
      nip: "1234563218",
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { nip: "nip_only_for_company" },
    });
  });

  it("nieistniejący/źle sformatowany id → 404", async () => {
    const session = await registerAccount("404");
    expect((await authed("get", `/clients/${randomUUID()}`, session)).status).toBe(404);
    expect((await authed("get", "/clients/nie-uuid", session)).status).toBe(404);
  });

  it("bez sesji → 401", async () => {
    expect((await http().get("/clients")).status).toBe(401);
  });
});

describe("obiekty (client_sites)", () => {
  it("dodaje, aktualizuje i usuwa obiekt klienta", async () => {
    const session = await registerAccount("obiekty");
    const client = await post("/clients", session, { kind: "individual", name: "Z obiektem" });
    const clientId = (client.body as { id: string }).id;

    const site = await post(`/clients/${clientId}/sites`, session, {
      label: "Biuro",
      address: "ul. Kwiatowa 5",
    });
    expect(site.status, JSON.stringify(site.body)).toBe(201);
    const siteId = (site.body as { id: string }).id;

    const detail = await authed("get", `/clients/${clientId}`, session);
    expect(detail.body).toMatchObject({ sites: [{ id: siteId, label: "Biuro" }] });

    const updated = await patch(`/clients/${clientId}/sites/${siteId}`, session, {
      label: "Nowe biuro",
      address: "ul. Kwiatowa 5",
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ label: "Nowe biuro" });

    expect((await authed("delete", `/clients/${clientId}/sites/${siteId}`, session)).status).toBe(
      204,
    );
    expect((await authed("get", `/clients/${clientId}`, session)).body).toMatchObject({
      sites: [],
    });
  });

  it("obiekt nieistniejącego klienta → 404 clients.not_found", async () => {
    const session = await registerAccount("obiekt-404");
    const res = await post(`/clients/${randomUUID()}/sites`, session, {
      label: "X",
      address: "Y",
    });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "clients.not_found" });
  });

  it("usunięcie klienta kasuje jego obiekty (API)", async () => {
    const session = await registerAccount("kaskada");
    const client = await post("/clients", session, { kind: "individual", name: "Kaskada" });
    const clientId = (client.body as { id: string }).id;
    await post(`/clients/${clientId}/sites`, session, { label: "A", address: "B" });
    await authed("delete", `/clients/${clientId}`, session);
    const rows = await admin.query("select 1 from client_sites where client_id = $1", [clientId]);
    expect(rows.rowCount).toBe(0);
  });
});

describe("izolacja firm (RLS) z poziomu API", () => {
  it("firma B nie widzi, nie edytuje i nie usuwa klienta firmy A", async () => {
    const sessionA = await registerAccount("iso-a");
    const sessionB = await registerAccount("iso-b");
    const client = await post("/clients", sessionA, { kind: "individual", name: "Klient A" });
    const id = (client.body as { id: string }).id;

    expect((await authed("get", `/clients/${id}`, sessionB)).status).toBe(404);
    expect(
      (await patch(`/clients/${id}`, sessionB, { kind: "individual", name: "Przejęty" })).status,
    ).toBe(404);
    expect((await authed("delete", `/clients/${id}`, sessionB)).status).toBe(404);

    // Dane A nietknięte.
    const still = await authed("get", `/clients/${id}`, sessionA);
    expect(still.body).toMatchObject({ name: "Klient A" });
  });

  it("firma B nie podłączy obiektu do klienta firmy A (złożony FK + RLS)", async () => {
    const sessionA = await registerAccount("iso-site-a");
    const sessionB = await registerAccount("iso-site-b");
    const client = await post("/clients", sessionA, { kind: "individual", name: "Klient A2" });
    const id = (client.body as { id: string }).id;

    const res = await post(`/clients/${id}/sites`, sessionB, { label: "X", address: "Y" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "clients.not_found" });
  });

  it("firma B widzi tylko swoich klientów na liście", async () => {
    const sessionA = await registerAccount("lista-a");
    const sessionB = await registerAccount("lista-b");
    await post("/clients", sessionA, { kind: "individual", name: "Tylko A" });
    const listB = await authed("get", "/clients", sessionB);
    expect((listB.body as { name: string }[]).map((c) => c.name)).not.toContain("Tylko A");
  });
});
