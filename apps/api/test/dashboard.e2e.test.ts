import "reflect-metadata";
import { randomBytes } from "node:crypto";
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
 * e2e Etap 2, krok 7: pulpit (GET /dashboard). Zlecenia wstawiamy wprost jako admin, z datami
 * liczonymi WZGLĘDEM „dziś w Warszawie” po stronie bazy – test nie zależy od pory uruchomienia
 * ani od tego, czy dziś jest pierwszy dzień miesiąca.
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-pulpit";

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
const post = (path: string, cookie: string, body?: object) =>
  authed("post", path, cookie).send(body ?? {});

function cookieOf(res: request.Response, name: string): string | undefined {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  const list = h === undefined ? [] : Array.isArray(h) ? h : [h];
  return list.find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))?.split(";")[0];
}

interface Account {
  session: string;
  tenantId: string;
}

async function registerAccount(local: string): Promise<Account> {
  const res = await post("/auth/register", "", {
    companyName: `Firma ${local}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email: `${local}-${RUN}@x.pl`,
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const session = cookieOf(res, "cf_session") ?? "";
  const me = await authed("get", "/auth/me", session);
  return { session, tenantId: (me.body as { tenant: { id: string } }).tenant.id };
}

async function createClient(a: Account, name = "Klient"): Promise<string> {
  const res = await post("/clients", a.session, { kind: "individual", name });
  return (res.body as { id: string }).id;
}

const EMPLOYEE = {
  fullName: "Jan Testowy",
  employmentType: "zlecenie",
  rateType: "hourly",
  rateCents: 3000,
};
async function createEmployee(a: Account, fullName = "Jan Testowy"): Promise<string> {
  const res = await post("/employees", a.session, { ...EMPLOYEE, fullName });
  return (res.body as { id: string }).id;
}

/** Moment w dniu „dziś + offset” o podanej godzinie czasu warszawskiego (SQL). */
const at = (offsetSql: string, time = "12:00") =>
  `(((now() at time zone 'Europe/Warsaw')::date + (${offsetSql})) + time '${time}') at time zone 'Europe/Warsaw'`;
const YESTERDAY = "-1";
const TODAY = "0";
const TOMORROW = "1";
/** Inny dzień TEGO SAMEGO miesiąca niż dziś (wczoraj, a pierwszego dnia miesiąca – jutro). */
const OTHER_DAY_THIS_MONTH = `case when extract(day from (now() at time zone 'Europe/Warsaw')::date) > 1 then -1 else 1 end`;
/** Ostatni dzień POPRZEDNIEGO miesiąca. */
const PREVIOUS_MONTH = `-(extract(day from (now() at time zone 'Europe/Warsaw')::date))::int`;

async function insertJob(
  a: Account,
  clientId: string,
  opts: {
    status: string;
    priceCents: number;
    day?: string | null; // null/undefined = bez terminu
    time?: string; // godzina czasu warszawskiego, domyślnie 12:00
    employeeId?: string | null;
  },
): Promise<void> {
  const when = opts.day === undefined || opts.day === null ? "null" : at(opts.day, opts.time);
  await admin.query(
    `insert into jobs (id, tenant_id, client_id, employee_id, status, price_cents, scheduled_at, checklist)
     values (gen_random_uuid(), $1, $2, $3, $4, $5, ${when}, '[]'::jsonb)`,
    [a.tenantId, clientId, opts.employeeId ?? null, opts.status, opts.priceCents],
  );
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

interface Dashboard {
  today: string;
  jobsToday: { planned: number; inProgress: number; done: number; total: number };
  revenueTodayCents: number;
  revenueMonthCents: number;
  jobsMonth: number;
  avgJobCents: number | null;
  newClientsMonth: number;
  totalClients: number;
  alerts: {
    unassignedJobsTotal: number;
    unassignedJobs: { id: string; clientName: string; scheduledAt: string | null }[];
    expiringDocumentsTotal: number;
    expiringDocuments: {
      employeeName: string;
      label: string;
      expiresAt: string;
      daysLeft: number;
    }[];
  };
}
async function dashboard(a: Account): Promise<Dashboard> {
  const res = await authed("get", "/dashboard", a.session);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Dashboard;
}

describe("pusta firma", () => {
  it("same zera, brak średniej (null, nie dzielenie przez 0) i puste alerty", async () => {
    const a = await registerAccount("pusta");
    const d = await dashboard(a);
    expect(d.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.jobsToday).toEqual({ planned: 0, inProgress: 0, done: 0, total: 0 });
    expect(d.revenueTodayCents).toBe(0);
    expect(d.revenueMonthCents).toBe(0);
    expect(d.jobsMonth).toBe(0);
    expect(d.avgJobCents).toBeNull();
    expect(d.newClientsMonth).toBe(0);
    expect(d.totalClients).toBe(0);
    expect(d.alerts.unassignedJobsTotal).toBe(0);
    expect(d.alerts.expiringDocumentsTotal).toBe(0);
  });

  it("bez sesji → 401", async () => {
    expect((await http().get("/dashboard")).status).toBe(401);
  });
});

describe("zlecenia dziś", () => {
  it("liczy wg grup statusów i sumuje przychód TYLKO z wykonanych", async () => {
    const a = await registerAccount("dzis");
    const c = await createClient(a);
    const emp = await createEmployee(a);
    const base = { employeeId: emp, day: TODAY };
    await insertJob(a, c, { ...base, status: "nowe", priceCents: 10000 });
    await insertJob(a, c, { ...base, status: "zaplanowane", priceCents: 10000 });
    await insertJob(a, c, { ...base, status: "w_drodze", priceCents: 10000 });
    await insertJob(a, c, { ...base, status: "w_realizacji", priceCents: 10000 });
    await insertJob(a, c, { ...base, status: "do_akceptacji", priceCents: 10000 });
    await insertJob(a, c, { ...base, status: "zakonczone", priceCents: 20000 });
    await insertJob(a, c, { ...base, status: "rozliczone", priceCents: 30000 });

    const d = await dashboard(a);
    expect(d.jobsToday).toEqual({ planned: 2, inProgress: 3, done: 2, total: 7 });
    expect(d.revenueTodayCents).toBe(50000);
  });

  it("zlecenia z innego dnia i bez terminu nie wchodzą do statystyk dnia", async () => {
    const a = await registerAccount("inny-dzien");
    const c = await createClient(a);
    const emp = await createEmployee(a);
    await insertJob(a, c, {
      status: "zakonczone",
      priceCents: 10000,
      day: YESTERDAY,
      employeeId: emp,
    });
    await insertJob(a, c, {
      status: "zakonczone",
      priceCents: 10000,
      day: TOMORROW,
      employeeId: emp,
    });
    await insertJob(a, c, { status: "zakonczone", priceCents: 10000, day: null, employeeId: emp });

    const d = await dashboard(a);
    expect(d.jobsToday.total).toBe(0);
    expect(d.revenueTodayCents).toBe(0);
  });
});

describe("statystyki miesiąca", () => {
  it("dzień liczony w czasie WARSZAWSKIM: 00:30 po polsku to jeszcze poprzedni dzień w UTC", async () => {
    const a = await registerAccount("strefa");
    const c = await createClient(a);
    const emp = await createEmployee(a);
    // 00:30 czasu polskiego „dziś” = 22:30 / 23:30 UTC DZIEŃ WCZEŚNIEJ. Gdyby dzień był liczony
    // w UTC, zlecenie wpadłoby w „wczoraj” i nie trafiłoby do statystyk dzisiejszych.
    await insertJob(a, c, {
      status: "zakonczone",
      priceCents: 12345,
      day: TODAY,
      time: "00:30",
      employeeId: emp,
    });
    // 23:30 czasu polskiego „dziś” = jeszcze „dziś” również w UTC – kontrola z drugiej strony.
    await insertJob(a, c, {
      status: "zakonczone",
      priceCents: 100,
      day: TODAY,
      time: "23:30",
      employeeId: emp,
    });
    const d = await dashboard(a);
    expect(d.jobsToday.done).toBe(2);
    expect(d.revenueTodayCents).toBe(12445);
  });

  it("przychód miesiąca obejmuje inne dni TEGO miesiąca, ale nie poprzedni miesiąc", async () => {
    const a = await registerAccount("miesiac");
    const c = await createClient(a);
    const emp = await createEmployee(a);
    await insertJob(a, c, { status: "zakonczone", priceCents: 10000, day: TODAY, employeeId: emp });
    await insertJob(a, c, {
      status: "rozliczone",
      priceCents: 20000,
      day: OTHER_DAY_THIS_MONTH,
      employeeId: emp,
    });
    await insertJob(a, c, {
      status: "zakonczone",
      priceCents: 90000,
      day: PREVIOUS_MONTH,
      employeeId: emp,
    });

    const d = await dashboard(a);
    expect(d.revenueMonthCents).toBe(30000);
    expect(d.jobsMonth).toBe(2);
    expect(d.revenueTodayCents).toBe(10000);
  });

  it("średnia wartość zlecenia = przychód miesiąca / liczba wykonanych (zaokrąglona)", async () => {
    const a = await registerAccount("srednia");
    const c = await createClient(a);
    const emp = await createEmployee(a);
    await insertJob(a, c, { status: "zakonczone", priceCents: 10000, day: TODAY, employeeId: emp });
    await insertJob(a, c, { status: "zakonczone", priceCents: 10001, day: TODAY, employeeId: emp });
    // Niewykonane nie wchodzą ani do przychodu, ani do mianownika średniej.
    await insertJob(a, c, {
      status: "zaplanowane",
      priceCents: 99999,
      day: TODAY,
      employeeId: emp,
    });

    const d = await dashboard(a);
    expect(d.revenueMonthCents).toBe(20001);
    expect(d.avgJobCents).toBe(10001); // 20001 / 2 = 10000.5 → zaokrąglenie w górę
    expect(d.jobsMonth).toBe(3);
  });

  it("klienci: nowi w tym miesiącu i wszyscy", async () => {
    const a = await registerAccount("klienci");
    await createClient(a, "Pierwszy");
    await createClient(a, "Drugi");
    await admin.query(
      `update clients set created_at = now() - interval '90 days' where name = 'Pierwszy' and tenant_id = $1`,
      [a.tenantId],
    );
    const d = await dashboard(a);
    expect(d.totalClients).toBe(2);
    expect(d.newClientsMonth).toBe(1);
  });
});

describe("alert: nieobsadzone zlecenia", () => {
  it("wlicza niewykonane bez pracownika (z terminem od dziś lub bez terminu); pomija resztę", async () => {
    const a = await registerAccount("nieobsadzone");
    const c = await createClient(a, "Klient alertu");
    const emp = await createEmployee(a);
    // wchodzą:
    await insertJob(a, c, { status: "nowe", priceCents: 100, day: TODAY });
    await insertJob(a, c, { status: "zaplanowane", priceCents: 100, day: TOMORROW });
    await insertJob(a, c, { status: "nowe", priceCents: 100, day: null });
    // NIE wchodzą:
    await insertJob(a, c, { status: "nowe", priceCents: 100, day: YESTERDAY }); // termin minął
    await insertJob(a, c, { status: "zakonczone", priceCents: 100, day: TODAY }); // wykonane
    await insertJob(a, c, { status: "nowe", priceCents: 100, day: TODAY, employeeId: emp }); // obsadzone

    const d = await dashboard(a);
    expect(d.alerts.unassignedJobsTotal).toBe(3);
    expect(d.alerts.unassignedJobs).toHaveLength(3);
    expect(d.alerts.unassignedJobs.every((j) => j.clientName === "Klient alertu")).toBe(true);
    // Kolejność: z terminem wg daty, bez terminu na końcu.
    expect(d.alerts.unassignedJobs.at(-1)?.scheduledAt).toBeNull();
  });

  it("lista ograniczona do 10, a licznik pokazuje prawdziwą liczbę", async () => {
    const a = await registerAccount("nieobsadzone-limit");
    const c = await createClient(a);
    for (let i = 0; i < 13; i++) {
      await insertJob(a, c, { status: "nowe", priceCents: 100, day: TOMORROW });
    }
    const d = await dashboard(a);
    expect(d.alerts.unassignedJobsTotal).toBe(13);
    expect(d.alerts.unassignedJobs).toHaveLength(10);
  });
});

describe("alert: wygasające dokumenty pracowników", () => {
  const inDays = (n: number) =>
    admin
      .query<{ d: string }>(
        `select to_char((now() at time zone 'Europe/Warsaw')::date + $1::int, 'YYYY-MM-DD') as d`,
        [n],
      )
      .then((r) => r.rows[0]?.d ?? "");

  async function addDoc(a: Account, employeeId: string, label: string, days: number) {
    const res = await post(`/employees/${employeeId}/documents`, a.session, {
      label,
      expiresAt: await inDays(days),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }

  it("pokazuje przeterminowane i kończące się w 30 dni, z liczbą dni; pomija dalsze", async () => {
    const a = await registerAccount("dokumenty");
    const emp = await createEmployee(a, "Ola Dokumentowa");
    await addDoc(a, emp, "Badania lekarskie", -3); // przeterminowany
    await addDoc(a, emp, "Szkolenie BHP", 10);
    await addDoc(a, emp, "Granica", 30); // dokładnie na granicy – wchodzi
    await addDoc(a, emp, "Za daleko", 31); // poza oknem – nie wchodzi

    const d = await dashboard(a);
    expect(d.alerts.expiringDocumentsTotal).toBe(3);
    expect(d.alerts.expiringDocuments.map((x) => [x.label, x.daysLeft])).toEqual([
      ["Badania lekarskie", -3],
      ["Szkolenie BHP", 10],
      ["Granica", 30],
    ]);
    expect(d.alerts.expiringDocuments[0]?.employeeName).toBe("Ola Dokumentowa");
  });

  it("dokumenty NIEAKTYWNEGO pracownika nie generują alertów", async () => {
    const a = await registerAccount("dokumenty-nieaktywny");
    const emp = await createEmployee(a, "Były Pracownik");
    await addDoc(a, emp, "Badania", -10);
    const off = await authed("patch", `/employees/${emp}`, a.session).send({
      ...EMPLOYEE,
      fullName: "Były Pracownik",
      active: false,
    });
    expect(off.status, JSON.stringify(off.body)).toBe(200);

    const d = await dashboard(a);
    expect(d.alerts.expiringDocumentsTotal).toBe(0);
  });

  it("lista ograniczona do 10, a licznik pokazuje prawdziwą liczbę", async () => {
    const a = await registerAccount("dokumenty-limit");
    const emp = await createEmployee(a);
    for (let i = 0; i < 12; i++) await addDoc(a, emp, `Dokument ${String(i)}`, i);
    const d = await dashboard(a);
    expect(d.alerts.expiringDocumentsTotal).toBe(12);
    expect(d.alerts.expiringDocuments).toHaveLength(10);
  });
});

describe("izolacja firm (RLS)", () => {
  it("pulpit firmy B nie widzi zleceń, klientów ani dokumentów firmy A", async () => {
    const a = await registerAccount("iso-a");
    const b = await registerAccount("iso-b");
    const c = await createClient(a, "Klient firmy A");
    const emp = await createEmployee(a);
    await insertJob(a, c, { status: "zakonczone", priceCents: 50000, day: TODAY, employeeId: emp });
    await insertJob(a, c, { status: "nowe", priceCents: 100, day: TOMORROW });
    const doc = await post(`/employees/${emp}/documents`, a.session, {
      label: "Badania",
      expiresAt: (
        await admin.query<{ d: string }>(
          `select to_char((now() at time zone 'Europe/Warsaw')::date - 5, 'YYYY-MM-DD') as d`,
        )
      ).rows[0]?.d,
    });
    expect(doc.status).toBe(201);

    const da = await dashboard(a);
    expect(da.revenueTodayCents).toBe(50000);
    expect(da.alerts.unassignedJobsTotal).toBe(1);
    expect(da.alerts.expiringDocumentsTotal).toBe(1);

    const db = await dashboard(b);
    expect(db.jobsToday.total).toBe(0);
    expect(db.revenueTodayCents).toBe(0);
    expect(db.revenueMonthCents).toBe(0);
    expect(db.totalClients).toBe(0);
    expect(db.alerts.unassignedJobsTotal).toBe(0);
    expect(db.alerts.expiringDocumentsTotal).toBe(0);
  });
});
