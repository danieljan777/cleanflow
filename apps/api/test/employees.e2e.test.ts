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
 * e2e Etap 2, krok 4: kartoteki pracowników i dokumenty. CRUD + izolacja firm z poziomu API
 * (wzorzec `clients.e2e.test.ts`; warstwa bazy już przetestowana w `packages/db/test/employees.test.ts`).
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-kadry";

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

const EMPLOYEE = {
  fullName: "Jan Testowy",
  employmentType: "zlecenie",
  rateType: "hourly",
  rateCents: 3000,
};

describe("CRUD pracowników", () => {
  it("tworzy pracownika i go odczytuje z pustą listą dokumentów", async () => {
    const session = await registerAccount("tworz");
    const created = await post("/employees", session, EMPLOYEE);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;

    const got = await authed("get", `/employees/${id}`, session);
    expect(got.body).toMatchObject({ ...EMPLOYEE, active: true, documents: [] });
  });

  it("lista pracowników posortowana po nazwisku", async () => {
    const session = await registerAccount("lista");
    await post("/employees", session, { ...EMPLOYEE, fullName: "Zet Pracownik" });
    await post("/employees", session, { ...EMPLOYEE, fullName: "Alfa Pracownik" });
    const list = await authed("get", "/employees", session);
    expect(list.status).toBe(200);
    expect((list.body as { fullName: string }[]).map((e) => e.fullName)).toEqual([
      "Alfa Pracownik",
      "Zet Pracownik",
    ]);
  });

  it("aktualizuje pracownika (w tym dezaktywację)", async () => {
    const session = await registerAccount("edycja");
    const created = await post("/employees", session, EMPLOYEE);
    const id = (created.body as { id: string }).id;
    const updated = await patch(`/employees/${id}`, session, {
      ...EMPLOYEE,
      fullName: "Po zmianie",
      active: false,
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ fullName: "Po zmianie", active: false });
  });

  it("usuwa pracownika – potem 404", async () => {
    const session = await registerAccount("usun");
    const created = await post("/employees", session, EMPLOYEE);
    const id = (created.body as { id: string }).id;
    expect((await authed("delete", `/employees/${id}`, session)).status).toBe(204);
    expect((await authed("get", `/employees/${id}`, session)).status).toBe(404);
  });

  it("walidacja: ujemna stawka → 400 z polem", async () => {
    const session = await registerAccount("walidacja");
    const res = await post("/employees", session, { ...EMPLOYEE, rateCents: -1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "validation.failed", fields: { rateCents: "rate_invalid" } });
  });

  it("nieistniejący/źle sformatowany id → 404", async () => {
    const session = await registerAccount("404");
    expect((await authed("get", `/employees/${randomUUID()}`, session)).status).toBe(404);
    expect((await authed("get", "/employees/nie-uuid", session)).status).toBe(404);
  });

  it("bez sesji → 401", async () => {
    expect((await http().get("/employees")).status).toBe(401);
  });
});

describe("dokumenty pracownika (employee_documents)", () => {
  it("dodaje, aktualizuje i usuwa dokument", async () => {
    const session = await registerAccount("dokumenty");
    const emp = await post("/employees", session, EMPLOYEE);
    const empId = (emp.body as { id: string }).id;

    const doc = await post(`/employees/${empId}/documents`, session, {
      label: "Badania lekarskie",
      expiresAt: "2027-06-01",
    });
    expect(doc.status, JSON.stringify(doc.body)).toBe(201);
    const docId = (doc.body as { id: string }).id;

    const detail = await authed("get", `/employees/${empId}`, session);
    expect(detail.body).toMatchObject({ documents: [{ id: docId, label: "Badania lekarskie" }] });

    const updated = await patch(`/employees/${empId}/documents/${docId}`, session, {
      label: "Badania lekarskie (ponowne)",
      expiresAt: "2028-01-01",
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ label: "Badania lekarskie (ponowne)" });

    expect((await authed("delete", `/employees/${empId}/documents/${docId}`, session)).status).toBe(
      204,
    );
    expect((await authed("get", `/employees/${empId}`, session)).body).toMatchObject({
      documents: [],
    });
  });

  it("dokument nieistniejącego pracownika → 404 employees.not_found", async () => {
    const session = await registerAccount("dok-404");
    const res = await post(`/employees/${randomUUID()}/documents`, session, {
      label: "X",
      expiresAt: "2027-01-01",
    });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "employees.not_found" });
  });

  it("usunięcie pracownika kasuje jego dokumenty (API)", async () => {
    const session = await registerAccount("kaskada");
    const emp = await post("/employees", session, EMPLOYEE);
    const empId = (emp.body as { id: string }).id;
    await post(`/employees/${empId}/documents`, session, {
      label: "X",
      expiresAt: "2027-01-01",
    });
    await authed("delete", `/employees/${empId}`, session);
    const rows = await admin.query("select 1 from employee_documents where employee_id = $1", [
      empId,
    ]);
    expect(rows.rowCount).toBe(0);
  });
});

describe("izolacja firm (RLS) z poziomu API", () => {
  it("firma B nie widzi, nie edytuje i nie usuwa pracownika firmy A", async () => {
    const sessionA = await registerAccount("iso-a");
    const sessionB = await registerAccount("iso-b");
    const emp = await post("/employees", sessionA, EMPLOYEE);
    const id = (emp.body as { id: string }).id;

    expect((await authed("get", `/employees/${id}`, sessionB)).status).toBe(404);
    expect(
      (await patch(`/employees/${id}`, sessionB, { ...EMPLOYEE, fullName: "Przejęty" })).status,
    ).toBe(404);
    expect((await authed("delete", `/employees/${id}`, sessionB)).status).toBe(404);

    const still = await authed("get", `/employees/${id}`, sessionA);
    expect(still.body).toMatchObject({ fullName: EMPLOYEE.fullName });
  });

  it("firma B nie podłączy dokumentu do pracownika firmy A (złożony FK + RLS)", async () => {
    const sessionA = await registerAccount("iso-doc-a");
    const sessionB = await registerAccount("iso-doc-b");
    const emp = await post("/employees", sessionA, EMPLOYEE);
    const id = (emp.body as { id: string }).id;

    const res = await post(`/employees/${id}/documents`, sessionB, {
      label: "X",
      expiresAt: "2027-01-01",
    });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "employees.not_found" });
  });

  it("firma B widzi tylko swoich pracowników na liście", async () => {
    const sessionA = await registerAccount("lista-a");
    const sessionB = await registerAccount("lista-b");
    await post("/employees", sessionA, { ...EMPLOYEE, fullName: "Tylko A" });
    const listB = await authed("get", "/employees", sessionB);
    expect((listB.body as { fullName: string }[]).map((e) => e.fullName)).not.toContain("Tylko A");
  });
});
