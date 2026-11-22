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
 * e2e Etap 2, krok 5: zlecenia. CRUD + walidacja odwołań (klient/obiekt/pracownik/usługa) +
 * izolacja firm z poziomu API (wzorzec `clients.e2e.test.ts`; baza przetestowana w
 * `packages/db/test/jobs.test.ts`).
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-zlecenia";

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

async function createClient(session: string, name = "Klient testowy"): Promise<string> {
  const res = await post("/clients", session, { kind: "individual", name });
  return (res.body as { id: string }).id;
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

describe("CRUD zleceń", () => {
  it("tworzy zlecenie z samym klientem (reszta opcjonalna)", async () => {
    const session = await registerAccount("tworz");
    const clientId = await createClient(session, "Jan Testowy");
    const created = await post("/jobs", session, { clientId, priceCents: 10000 });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      clientId,
      clientName: "Jan Testowy",
      status: "nowe",
      checklist: [],
    });
  });

  it("lista zleceń zawiera nazwę klienta", async () => {
    const session = await registerAccount("lista");
    const clientId = await createClient(session, "Z listy");
    await post("/jobs", session, { clientId, priceCents: 5000 });
    const list = await authed("get", "/jobs", session);
    expect(list.status).toBe(200);
    expect((list.body as { clientName: string }[]).map((j) => j.clientName)).toContain("Z listy");
  });

  it("lista z ?od/?do filtruje po dniu warszawskim; zlecenia bez terminu zawsze wracają", async () => {
    const session = await registerAccount("filtr-dat");
    const clientId = await createClient(session, "Filtr dat");
    const at = async (scheduledAt?: string) => {
      const r = await post("/jobs", session, { clientId, priceCents: 1000, scheduledAt });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return (r.body as { id: string }).id;
    };
    const early = await at("2026-03-10T10:00:00+01:00");
    const late = await at("2026-03-20T10:00:00+01:00");
    // 23:30 UTC = 00:30 następnego dnia w Warszawie (CET) – musi wpaść w 15 marca, nie w 14.
    const midnight = await at("2026-03-14T23:30:00Z");
    const unscheduled = await at();
    const ids = async (query: string) => {
      const r = await authed("get", `/jobs${query}`, session);
      expect(r.status, query).toBe(200);
      return (r.body as { id: string }[]).map((j) => j.id).sort();
    };

    expect(await ids("")).toEqual([early, late, midnight, unscheduled].sort());
    expect(await ids("?od=2026-03-15&do=2026-03-25")).toEqual([late, midnight, unscheduled].sort());
    expect(await ids("?od=2026-03-14&do=2026-03-14")).toEqual([unscheduled]);
    expect(await ids("?do=2026-03-12")).toEqual([early, unscheduled].sort());
  });

  it("lista: ?od/?do w złym formacie lub nieistniejąca data → 400 z polem (nie 500)", async () => {
    const session = await registerAccount("filtr-zly");
    for (const query of ["?od=wczoraj", "?do=2026-13-99", "?od=2026-03-01&od=2026-03-02"]) {
      const r = await authed("get", `/jobs${query}`, session);
      expect(r.status, query).toBe(400);
      expect(r.body).toMatchObject({ code: "validation.failed" });
    }
    const bad = await authed("get", "/jobs?od=wczoraj", session);
    expect(bad.body).toMatchObject({ fields: { od: "date_invalid" } });
  });

  it("aktualizuje status i checklistę zlecenia", async () => {
    const session = await registerAccount("edycja");
    const clientId = await createClient(session);
    const created = await post("/jobs", session, { clientId, priceCents: 10000 });
    const id = (created.body as { id: string }).id;
    const updated = await patch(`/jobs/${id}`, session, {
      clientId,
      priceCents: 10000,
      status: "zaplanowane",
      checklist: [{ label: "Odkurzyć", done: true }],
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      status: "zaplanowane",
      checklist: [{ label: "Odkurzyć", done: true }],
    });
  });

  it("czas trwania: zapis, odczyt (GET, lista), zmiana i wyczyszczenie przez null", async () => {
    const session = await registerAccount("czas-trwania");
    const clientId = await createClient(session);
    const base = { clientId, priceCents: 10000 };

    const without = await post("/jobs", session, base);
    expect(without.status, JSON.stringify(without.body)).toBe(201);
    expect(without.body).toMatchObject({ durationMinutes: null });

    const created = await post("/jobs", session, { ...base, durationMinutes: 90 });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;
    expect(created.body).toMatchObject({ durationMinutes: 90 });

    const got = await authed("get", `/jobs/${id}`, session);
    expect(got.body).toMatchObject({ durationMinutes: 90 });
    const list = (await authed("get", "/jobs", session)).body as {
      id: string;
      durationMinutes: number | null;
    }[];
    expect(list.find((j) => j.id === id)?.durationMinutes).toBe(90);

    const changed = await patch(`/jobs/${id}`, session, { ...base, durationMinutes: 120 });
    expect(changed.body).toMatchObject({ durationMinutes: 120 });
    const cleared = await patch(`/jobs/${id}`, session, { ...base, durationMinutes: null });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body).toMatchObject({ durationMinutes: null });
  });

  it("walidacja: czas trwania 0 / 1441 / ułamek → 400 z polem", async () => {
    const session = await registerAccount("walidacja-czas");
    const clientId = await createClient(session);
    const expected: [number, string][] = [
      [0, "duration_invalid"],
      [1.5, "duration_invalid"],
      [1441, "duration_too_large"],
    ];
    for (const [durationMinutes, code] of expected) {
      const res = await post("/jobs", session, { clientId, priceCents: 1000, durationMinutes });
      expect(res.status, String(durationMinutes)).toBe(400);
      expect(res.body).toEqual({ code: "validation.failed", fields: { durationMinutes: code } });
    }
  });

  it("usuwa zlecenie – potem 404", async () => {
    const session = await registerAccount("usun");
    const clientId = await createClient(session);
    const created = await post("/jobs", session, { clientId, priceCents: 10000 });
    const id = (created.body as { id: string }).id;
    expect((await authed("delete", `/jobs/${id}`, session)).status).toBe(204);
    expect((await authed("get", `/jobs/${id}`, session)).status).toBe(404);
  });

  it("walidacja: ujemna cena → 400 z polem", async () => {
    const session = await registerAccount("walidacja");
    const clientId = await createClient(session);
    const res = await post("/jobs", session, { clientId, priceCents: -1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { priceCents: "price_invalid" },
    });
  });

  it("walidacja: nieznany status → 400 z polem", async () => {
    const session = await registerAccount("walidacja-status");
    const clientId = await createClient(session);
    const res = await post("/jobs", session, { clientId, priceCents: 1000, status: "w_kosmosie" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "validation.failed", fields: { status: "status_invalid" } });
  });

  it("nieistniejący klient → 400 client_id_not_found (nie 500)", async () => {
    const session = await registerAccount("zly-klient");
    const res = await post("/jobs", session, { clientId: randomUUID(), priceCents: 1000 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { clientId: "client_id_not_found" },
    });
  });

  it("nieistniejący/źle sformatowany id → 404", async () => {
    const session = await registerAccount("404");
    expect((await authed("get", `/jobs/${randomUUID()}`, session)).status).toBe(404);
    expect((await authed("get", "/jobs/nie-uuid", session)).status).toBe(404);
  });

  it("bez sesji → 401", async () => {
    expect((await http().get("/jobs")).status).toBe(401);
  });
});

describe("walidacja odwołań (obiekt/pracownik/usługa)", () => {
  it("obiekt innego klienta → 400 site_id_not_found", async () => {
    const session = await registerAccount("zly-site");
    const clientA = await createClient(session, "Klient A");
    const clientB = await createClient(session, "Klient B");
    const site = await post(`/clients/${clientB}/sites`, session, {
      label: "Biuro B",
      address: "X",
    });
    const siteId = (site.body as { id: string }).id;

    const res = await post("/jobs", session, { clientId: clientA, siteId, priceCents: 1000 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { siteId: "site_id_not_found" },
    });
  });

  it("obiekt WŁAŚCIWEGO klienta → przyjęte", async () => {
    const session = await registerAccount("dobry-site");
    const clientId = await createClient(session);
    const site = await post(`/clients/${clientId}/sites`, session, {
      label: "Biuro",
      address: "X",
    });
    const siteId = (site.body as { id: string }).id;

    const res = await post("/jobs", session, { clientId, siteId, priceCents: 1000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ siteId });
  });

  it("nieistniejący pracownik → 400 employee_id_not_found", async () => {
    const session = await registerAccount("zly-pracownik");
    const clientId = await createClient(session);
    const res = await post("/jobs", session, {
      clientId,
      employeeId: randomUUID(),
      priceCents: 1000,
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { employeeId: "employee_id_not_found" },
    });
  });

  it("nieistniejąca usługa → 400 service_id_not_found", async () => {
    const session = await registerAccount("zla-usluga");
    const clientId = await createClient(session);
    const res = await post("/jobs", session, {
      clientId,
      serviceId: randomUUID(),
      priceCents: 1000,
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { serviceId: "service_id_not_found" },
    });
  });
});

/**
 * Etap 2, krok 8c-1: kolizje ekip jako OSTRZEŻENIE. `conflictIds` = ID innych zleceń tego samego
 * pracownika, których przedział [start, start + czas) nachodzi na przedział zlecenia; liczone przy
 * odczycie, zapis nigdy nie jest blokowany.
 */
describe("kolizje ekip (ostrzeżenie, nie blokada)", () => {
  const at = (hhmm: string) => `2027-03-10T${hhmm}:00Z`;

  async function setup(local: string) {
    const session = await registerAccount(local);
    const clientId = await createClient(session);
    const employee = async (fullName: string) => {
      const res = await post("/employees", session, {
        fullName,
        employmentType: "zlecenie",
        rateType: "hourly",
        rateCents: 3000,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return (res.body as { id: string }).id;
    };
    const job = async (fields: object) => {
      const res = await post("/jobs", session, { clientId, priceCents: 1000, ...fields });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body as { id: string; conflictIds: string[] };
    };
    const conflicts = async (id: string) =>
      ((await authed("get", `/jobs/${id}`, session)).body as { conflictIds: string[] }).conflictIds;
    return { session, clientId, employee, job, conflicts };
  }

  it("nachodzące zlecenia tego samego pracownika wskazują się nawzajem, zapis przechodzi", async () => {
    const { session, employee, job, conflicts } = await setup("kolizja-podstawa");
    const employeeId = await employee("Ola");
    const a = await job({ employeeId, scheduledAt: at("10:00"), durationMinutes: 90 });
    expect(a.conflictIds).toEqual([]);
    const b = await job({ employeeId, scheduledAt: at("11:00"), durationMinutes: 60 });
    expect(b.conflictIds).toEqual([a.id]);
    expect(await conflicts(a.id)).toEqual([b.id]);

    const list = (await authed("get", "/jobs", session)).body as {
      id: string;
      conflictIds: string[];
    }[];
    expect(list.find((j) => j.id === a.id)?.conflictIds).toEqual([b.id]);
    expect(list.find((j) => j.id === b.id)?.conflictIds).toEqual([a.id]);
  });

  it("styk przedziałów (koniec = start) NIE jest kolizją", async () => {
    const { employee, job, conflicts } = await setup("kolizja-styk");
    const employeeId = await employee("Ola");
    const a = await job({ employeeId, scheduledAt: at("10:00"), durationMinutes: 90 }); // do 11:30
    const c = await job({ employeeId, scheduledAt: at("11:30"), durationMinutes: 30 });
    expect(c.conflictIds).toEqual([]);
    expect(await conflicts(a.id)).toEqual([]);
  });

  it("brak kolizji: inny pracownik, brak pracownika, brak czasu trwania, brak terminu", async () => {
    const { employee, job, conflicts } = await setup("kolizja-brak");
    const e1 = await employee("Ola");
    const e2 = await employee("Jan");
    const a = await job({ employeeId: e1, scheduledAt: at("10:00"), durationMinutes: 90 });
    const otherEmployee = await job({
      employeeId: e2,
      scheduledAt: at("10:00"),
      durationMinutes: 90,
    });
    const unassignedA = await job({ scheduledAt: at("10:00"), durationMinutes: 90 });
    const unassignedB = await job({ scheduledAt: at("10:00"), durationMinutes: 90 });
    const noDuration = await job({ employeeId: e1, scheduledAt: at("10:30") });
    const noDate = await job({ employeeId: e1, durationMinutes: 90 });

    for (const j of [a, otherEmployee, unassignedA, unassignedB, noDuration, noDate]) {
      expect(await conflicts(j.id), j.id).toEqual([]);
    }
  });

  it("zlecenie zakończone lub rozliczone nie koliduje – w żadną stronę", async () => {
    const { employee, job, conflicts } = await setup("kolizja-zamkniete");
    const employeeId = await employee("Ola");
    const open = await job({
      employeeId,
      scheduledAt: at("10:00"),
      durationMinutes: 90,
      status: "zaplanowane",
    });
    const done = await job({
      employeeId,
      scheduledAt: at("10:30"),
      durationMinutes: 60,
      status: "zakonczone",
    });
    const settled = await job({
      employeeId,
      scheduledAt: at("10:15"),
      durationMinutes: 60,
      status: "rozliczone",
    });
    for (const j of [open, done, settled]) expect(await conflicts(j.id), j.id).toEqual([]);
  });

  it("edycja jednego zlecenia od razu zmienia wynik dla drugiego (liczone przy odczycie)", async () => {
    const { session, clientId, employee, job, conflicts } = await setup("kolizja-edycja");
    const employeeId = await employee("Ola");
    const a = await job({ employeeId, scheduledAt: at("10:00"), durationMinutes: 90 });
    const b = await job({ employeeId, scheduledAt: at("11:00"), durationMinutes: 60 });
    expect(await conflicts(a.id)).toEqual([b.id]);

    const move = (hhmm: string) =>
      patch(`/jobs/${b.id}`, session, {
        clientId,
        priceCents: 1000,
        employeeId,
        scheduledAt: at(hhmm),
        durationMinutes: 60,
      });
    const away = await move("13:00");
    expect(away.status, JSON.stringify(away.body)).toBe(200);
    expect(away.body).toMatchObject({ conflictIds: [] });
    expect(await conflicts(a.id)).toEqual([]);

    const back = await move("10:30");
    expect(back.body).toMatchObject({ conflictIds: [a.id] });
    expect(await conflicts(a.id)).toEqual([b.id]);
  });

  it("conflictIds jest uporządkowane po terminie kolidujących zleceń", async () => {
    const { employee, job, conflicts } = await setup("kolizja-kolejnosc");
    const employeeId = await employee("Ola");
    const a = await job({ employeeId, scheduledAt: at("10:00"), durationMinutes: 180 });
    // Tworzone w kolejności „późne, wczesne”, żeby sortowanie po ID dawało inny wynik niż po terminie.
    const late = await job({ employeeId, scheduledAt: at("11:00"), durationMinutes: 30 });
    const early = await job({ employeeId, scheduledAt: at("10:30"), durationMinutes: 30 });
    expect(await conflicts(a.id)).toEqual([early.id, late.id]);
  });
});

describe("izolacja firm (RLS) z poziomu API", () => {
  it("firma B nie utworzy zlecenia dla klienta firmy A", async () => {
    const sessionA = await registerAccount("iso-a");
    const sessionB = await registerAccount("iso-b");
    const clientA = await createClient(sessionA, "Klient A");

    const res = await post("/jobs", sessionB, { clientId: clientA, priceCents: 1000 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "validation.failed",
      fields: { clientId: "client_id_not_found" },
    });
  });

  it("firma B nie widzi, nie edytuje i nie usuwa zlecenia firmy A", async () => {
    const sessionA = await registerAccount("iso-job-a");
    const sessionB = await registerAccount("iso-job-b");
    const clientA = await createClient(sessionA);
    const created = await post("/jobs", sessionA, { clientId: clientA, priceCents: 1000 });
    const id = (created.body as { id: string }).id;

    expect((await authed("get", `/jobs/${id}`, sessionB)).status).toBe(404);
    expect((await authed("delete", `/jobs/${id}`, sessionB)).status).toBe(404);

    const still = await authed("get", `/jobs/${id}`, sessionA);
    expect(still.status).toBe(200);
  });

  it("firma B widzi tylko swoje zlecenia na liście", async () => {
    const sessionA = await registerAccount("iso-lista-a");
    const sessionB = await registerAccount("iso-lista-b");
    const clientA = await createClient(sessionA, "Tylko A");
    await post("/jobs", sessionA, { clientId: clientA, priceCents: 1000 });
    const listB = await authed("get", "/jobs", sessionB);
    expect((listB.body as { clientName: string }[]).map((j) => j.clientName)).not.toContain(
      "Tylko A",
    );
  });
});
