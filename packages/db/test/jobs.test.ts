import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../src/tenant.js";
import { createTestDatabase, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Krok 5 (Etap 2 – zlecenia). Izolacja firm (RLS), złożony FK na clientId (CASCADE),
 * CHECK na status/cenę. siteId/employeeId/serviceId celowo BEZ złożonego FK (patrz
 * komentarz przy `jobs` w schema.ts) – tu sprawdzamy tylko, że są zwykłymi kolumnami.
 */
let testDb: TestDatabase;
let admin: pg.Pool;
let appPool: pg.Pool;
let app: ReturnType<typeof drizzle>;
const { CHECK_VIOLATION } = SQLSTATE;

const ids = { A: "", B: "", clientA: "", clientB: "" };

async function expectDrizzleError(
  promise: Promise<unknown>,
  code: string,
  constraint?: string,
): Promise<void> {
  const err: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  const pgErr = (err instanceof pg.DatabaseError ? err : (err as { cause?: unknown }).cause) as
    pg.DatabaseError | undefined;
  expect(pgErr, "zapytanie powinno zostać odrzucone").toBeInstanceOf(pg.DatabaseError);
  expect(pgErr?.code, pgErr?.message).toBe(code);
  if (constraint) expect(pgErr?.constraint).toBe(constraint);
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  appPool = new pg.Pool({ ...testDb.app, max: 5 });
  app = drizzle(appPool);

  const one = async (q: string) => (await admin.query<{ id: string }>(q)).rows[0]?.id ?? "";
  ids.A = await one(`insert into tenants (name) values ('Firma A') returning id`);
  ids.B = await one(`insert into tenants (name) values ('Firma B') returning id`);
  ids.clientA = await one(
    `insert into clients (tenant_id, kind, name) values ('${ids.A}', 'individual', 'Klient A') returning id`,
  );
  ids.clientB = await one(
    `insert into clients (tenant_id, kind, name) values ('${ids.B}', 'individual', 'Klient B') returning id`,
  );
});

afterAll(async () => {
  await Promise.all([admin.end(), appPool.end()]);
  await testDb.drop();
});

async function createJob(
  tenantId: string,
  clientId: string,
  fields: { status?: string; priceCents?: number; durationMinutes?: number } = {},
): Promise<string> {
  const id = randomUUID();
  await withTenant(app, tenantId, (tx) =>
    tx.execute(sql`
      insert into jobs (id, tenant_id, client_id, status, price_cents, duration_minutes)
      values (
        ${id}, ${tenantId}, ${clientId}, ${fields.status ?? "nowe"}, ${fields.priceCents ?? 10000},
        ${fields.durationMinutes ?? null}
      )
    `),
  );
  return id;
}

describe("izolacja firm", () => {
  it("firma A widzi tylko swoje zlecenia", async () => {
    const a = await createJob(ids.A, ids.clientA);
    await createJob(ids.B, ids.clientB);
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) => (await tx.execute<{ id: string }>(sql`select id from jobs`)).rows,
    );
    expect(rows.map((r) => r.id)).toEqual([a]);
  });

  it("firma B nie widzi zlecenia firmy A po ID", async () => {
    const a = await createJob(ids.A, ids.clientA);
    const rows = await withTenant(
      app,
      ids.B,
      async (tx) =>
        (await tx.execute<{ id: string }>(sql`select id from jobs where id = ${a}`)).rows,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("ograniczenia danych (CHECK i złożony FK)", () => {
  it("poprawne zlecenie z checklistą JSONB", async () => {
    const id = randomUUID();
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`
        insert into jobs (id, tenant_id, client_id, status, price_cents, checklist)
        values (${id}, ${ids.A}, ${ids.clientA}, 'zaplanowane', 15000,
          '[{"label":"Odkurzyć","done":false},{"label":"Umyć podłogi","done":true}]'::jsonb)
      `),
    );
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (
          await tx.execute<{ checklist: { label: string; done: boolean }[] }>(
            sql`select checklist from jobs where id = ${id}`,
          )
        ).rows,
    );
    expect(rows[0]?.checklist).toEqual([
      { label: "Odkurzyć", done: false },
      { label: "Umyć podłogi", done: true },
    ]);
  });

  it("nieznany status – odrzucony", async () => {
    await expectDrizzleError(
      createJob(ids.A, ids.clientA, { status: "w_kosmosie" }),
      CHECK_VIOLATION,
      "jobs_status_valid",
    );
  });

  it("ujemna cena – odrzucona", async () => {
    await expectDrizzleError(
      createJob(ids.A, ids.clientA, { priceCents: -1 }),
      CHECK_VIOLATION,
      "jobs_price_nonnegative",
    );
  });

  it("czas trwania: NULL i dodatnia liczba minut przyjęte", async () => {
    const without = await createJob(ids.A, ids.clientA);
    const withDuration = await createJob(ids.A, ids.clientA, { durationMinutes: 90 });
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (
          await tx.execute<{ id: string; duration_minutes: number | null }>(
            sql`select id, duration_minutes from jobs where id in (${without}, ${withDuration})`,
          )
        ).rows,
    );
    const byId = new Map(rows.map((r) => [r.id, r.duration_minutes]));
    expect(byId.get(without)).toBeNull();
    expect(byId.get(withDuration)).toBe(90);
  });

  it("czas trwania: zero i wartość ujemna – odrzucone", async () => {
    for (const durationMinutes of [0, -15]) {
      await expectDrizzleError(
        createJob(ids.A, ids.clientA, { durationMinutes }),
        CHECK_VIOLATION,
        "jobs_duration_minutes_positive",
      );
    }
  });

  it("firma B nie utworzy zlecenia dla klienta firmy A (złożony FK + RLS)", async () => {
    await expect(createJob(ids.B, ids.clientA)).rejects.toThrow();
  });

  it("usunięcie klienta kasuje jego zlecenia (kaskada)", async () => {
    const id = randomUUID();
    const clientId =
      (
        await admin.query<{ id: string }>(
          `insert into clients (tenant_id, kind, name) values ($1, 'individual', 'Do kaskady') returning id`,
          [ids.A],
        )
      ).rows[0]?.id ?? "";
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`
        insert into jobs (id, tenant_id, client_id, price_cents) values (${id}, ${ids.A}, ${clientId}, 1000)
      `),
    );
    await admin.query("delete from clients where id = $1", [clientId]);
    const rows = await admin.query("select 1 from jobs where id = $1", [id]);
    expect(rows.rowCount).toBe(0);
  });

  it("domyślny status to „nowe”, domyślna checklista pusta", async () => {
    const id = await createJob(ids.A, ids.clientA);
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (
          await tx.execute<{ status: string; checklist: unknown[] }>(
            sql`select status, checklist from jobs where id = ${id}`,
          )
        ).rows,
    );
    expect(rows[0]?.status).toBe("nowe");
    expect(rows[0]?.checklist).toEqual([]);
  });
});
