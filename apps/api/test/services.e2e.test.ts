import "reflect-metadata";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e Etap 2, krok 3: katalog usług. CRUD + izolacja firm z poziomu API
 * (wzorzec `clients.e2e.test.ts`; warstwa bazy już przetestowana w `packages/db/test/services.test.ts`).
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-uslugi";

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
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

const SERVICE = {
  name: "Mycie okien",
  unit: "okno",
  basePriceCents: 1500,
  defaultChecklist: ["Umyć od zewnątrz", "Umyć od wewnątrz", "Przetrzeć ramy"],
};

describe("CRUD usług", () => {
  it("tworzy usługę i ją odczytuje", async () => {
    const session = await registerAccount("tworz");
    const created = await post("/services", session, SERVICE);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject(SERVICE);
    const id = (created.body as { id: string }).id;

    const got = await authed("get", `/services/${id}`, session);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject(SERVICE);
  });

  it("norma czasowa jest opcjonalna, lista czynności domyślnie pusta", async () => {
    const session = await registerAccount("opcje");
    const created = await post("/services", session, {
      name: "Sprzątanie biura",
      unit: "godzina",
      basePriceCents: 8000,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ normMinutes: null, defaultChecklist: [] });
  });

  it("lista usług posortowana po nazwie", async () => {
    const session = await registerAccount("lista");
    await post("/services", session, { ...SERVICE, name: "Zet" });
    await post("/services", session, { ...SERVICE, name: "Alfa" });
    const list = await authed("get", "/services", session);
    expect(list.status).toBe(200);
    expect((list.body as { name: string }[]).map((s) => s.name)).toEqual(["Alfa", "Zet"]);
  });

  it("aktualizuje usługę", async () => {
    const session = await registerAccount("edycja");
    const created = await post("/services", session, SERVICE);
    const id = (created.body as { id: string }).id;
    const updated = await patch(`/services/${id}`, session, {
      ...SERVICE,
      name: "Mycie okien XL",
      basePriceCents: 2000,
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ name: "Mycie okien XL", basePriceCents: 2000 });
  });

  it("usuwa usługę – potem 404", async () => {
    const session = await registerAccount("usun");
    const created = await post("/services", session, SERVICE);
    const id = (created.body as { id: string }).id;
    expect((await authed("delete", `/services/${id}`, session)).status).toBe(204);
    expect((await authed("get", `/services/${id}`, session)).status).toBe(404);
  });

  it("walidacja: ujemna cena → 400 z polem", async () => {
    const session = await registerAccount("walidacja");
    const res = await post("/services", session, { ...SERVICE, basePriceCents: -1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { basePriceCents: "base_price_invalid" },
    });
  });

  it("walidacja: nieznana jednostka → 400 z polem", async () => {
    const session = await registerAccount("walidacja-unit");
    const res = await post("/services", session, { ...SERVICE, unit: "litr" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "validation.failed", fields: { unit: "unit_invalid" } });
  });

  it("nieistniejący/źle sformatowany id → 404", async () => {
    const session = await registerAccount("404");
    expect((await authed("get", `/services/${randomUUID()}`, session)).status).toBe(404);
    expect((await authed("get", "/services/nie-uuid", session)).status).toBe(404);
  });

  it("bez sesji → 401", async () => {
    expect((await http().get("/services")).status).toBe(401);
  });
});

describe("izolacja firm (RLS) z poziomu API", () => {
  it("firma B nie widzi, nie edytuje i nie usuwa usługi firmy A", async () => {
    const sessionA = await registerAccount("iso-a");
    const sessionB = await registerAccount("iso-b");
    const created = await post("/services", sessionA, SERVICE);
    const id = (created.body as { id: string }).id;

    expect((await authed("get", `/services/${id}`, sessionB)).status).toBe(404);
    expect(
      (await patch(`/services/${id}`, sessionB, { ...SERVICE, name: "Przejęta" })).status,
    ).toBe(404);
    expect((await authed("delete", `/services/${id}`, sessionB)).status).toBe(404);

    const still = await authed("get", `/services/${id}`, sessionA);
    expect(still.body).toMatchObject({ name: SERVICE.name });
  });

  it("firma B widzi tylko swoje usługi na liście", async () => {
    const sessionA = await registerAccount("lista-a");
    const sessionB = await registerAccount("lista-b");
    await post("/services", sessionA, { ...SERVICE, name: "Tylko A" });
    const listB = await authed("get", "/services", sessionB);
    expect((listB.body as { name: string }[]).map((s) => s.name)).not.toContain("Tylko A");
  });
});
