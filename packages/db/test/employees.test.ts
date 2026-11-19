import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../src/tenant.js";
import { createTestDatabase, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Krok 4 (Etap 2 – kartoteki pracowników). Izolacja firm (RLS) + złożony FK dla
 * employee_documents (wzorzec clients/client_sites), CHECK na typ zatrudnienia/stawkę/nazwę.
 */
let testDb: TestDatabase;
let admin: pg.Pool;
let appPool: pg.Pool;
let app: ReturnType<typeof drizzle>;
const { CHECK_VIOLATION } = SQLSTATE;

const ids = { A: "", B: "" };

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
});

afterAll(async () => {
  await Promise.all([admin.end(), appPool.end()]);
  await testDb.drop();
});

async function createEmployee(
  tenantId: string,
  fields: {
    fullName?: string;
    employmentType?: string;
    rateType?: string;
    rateCents?: number;
    email?: string | null;
  } = {},
): Promise<string> {
  const id = randomUUID();
  await withTenant(app, tenantId, (tx) =>
    tx.execute(sql`
      insert into employees (id, tenant_id, full_name, employment_type, rate_type, rate_cents, email)
      values (
        ${id}, ${tenantId}, ${fields.fullName ?? "Jan Testowy"},
        ${fields.employmentType ?? "zlecenie"}, ${fields.rateType ?? "hourly"},
        ${fields.rateCents ?? 3000}, ${fields.email ?? null}
      )
    `),
  );
  return id;
}

async function createDocument(
  tenantId: string,
  employeeId: string,
  fields: { label?: string; expiresAt?: string } = {},
): Promise<void> {
  await withTenant(app, tenantId, (tx) =>
    tx.execute(sql`
      insert into employee_documents (tenant_id, employee_id, label, expires_at)
      values (${tenantId}, ${employeeId}, ${fields.label ?? "Badania lekarskie"}, ${fields.expiresAt ?? "2027-01-01"})
    `),
  );
}

describe("izolacja firm", () => {
  it("firma A widzi tylko swoich pracowników", async () => {
    const a = await createEmployee(ids.A, { fullName: "Pracownik A" });
    await createEmployee(ids.B, { fullName: "Pracownik B" });
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) => (await tx.execute<{ id: string }>(sql`select id from employees`)).rows,
    );
    expect(rows.map((r) => r.id)).toEqual([a]);
  });

  it("firma B nie widzi pracownika firmy A po ID", async () => {
    const a = await createEmployee(ids.A, { fullName: "Tylko A" });
    const rows = await withTenant(
      app,
      ids.B,
      async (tx) =>
        (await tx.execute<{ id: string }>(sql`select id from employees where id = ${a}`)).rows,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("ograniczenia danych (CHECK)", () => {
  it("poprawny pracownik – zapisuje kwalifikacje i języki w kolejności", async () => {
    const id = randomUUID();
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`
        insert into employees (id, tenant_id, full_name, employment_type, rate_type, rate_cents, qualifications, languages)
        values (${id}, ${ids.A}, 'Pełne dane', 'umowa_o_prace', 'hourly', 3500,
          ARRAY['praca na wysokości', 'maszyny czyszczące']::text[], ARRAY['pl', 'ua']::text[])
      `),
    );
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (
          await tx.execute<{ qualifications: string[]; languages: string[] }>(
            sql`select qualifications, languages from employees where id = ${id}`,
          )
        ).rows,
    );
    expect(rows[0]?.qualifications).toEqual(["praca na wysokości", "maszyny czyszczące"]);
    expect(rows[0]?.languages).toEqual(["pl", "ua"]);
  });

  it("nieznana forma zatrudnienia – odrzucona", async () => {
    await expectDrizzleError(
      createEmployee(ids.A, { employmentType: "etat_kosmiczny" }),
      CHECK_VIOLATION,
      "employees_employment_type_valid",
    );
  });

  it("nieznany typ stawki – odrzucony", async () => {
    await expectDrizzleError(
      createEmployee(ids.A, { rateType: "akord_abstrakcyjny" }),
      CHECK_VIOLATION,
      "employees_rate_type_valid",
    );
  });

  it("ujemna stawka – odrzucona", async () => {
    await expectDrizzleError(
      createEmployee(ids.A, { rateCents: -1 }),
      CHECK_VIOLATION,
      "employees_rate_nonnegative",
    );
  });

  it("pusta nazwa – odrzucona", async () => {
    await expectDrizzleError(
      createEmployee(ids.A, { fullName: "   " }),
      CHECK_VIOLATION,
      "employees_full_name_length",
    );
  });

  it("niepoprawny e-mail – odrzucony", async () => {
    await expectDrizzleError(
      createEmployee(ids.A, { email: "nie-email" }),
      CHECK_VIOLATION,
      "employees_email_format",
    );
  });

  it("domyślnie zatrudniony (active = true)", async () => {
    const id = await createEmployee(ids.A);
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (await tx.execute<{ active: boolean }>(sql`select active from employees where id = ${id}`))
          .rows,
    );
    expect(rows[0]?.active).toBe(true);
  });
});

describe("dokumenty pracownika (employee_documents)", () => {
  it("dodaje dokument z terminem ważności", async () => {
    const empId = await createEmployee(ids.A, { fullName: "Z dokumentem" });
    await createDocument(ids.A, empId, { label: "Szkolenie BHP", expiresAt: "2026-12-31" });
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (
          await tx.execute<{ label: string; expires_at: string }>(
            sql`select label, expires_at from employee_documents where employee_id = ${empId}`,
          )
        ).rows,
    );
    expect(rows[0]?.label).toBe("Szkolenie BHP");
  });

  it("firma B nie podłączy dokumentu do pracownika firmy A (złożony FK + RLS)", async () => {
    const empId = await createEmployee(ids.A, { fullName: "Chroniony" });
    await expect(
      withTenant(app, ids.B, (tx) =>
        tx.execute(sql`
          insert into employee_documents (tenant_id, employee_id, label, expires_at)
          values (${ids.B}, ${empId}, 'X', '2027-01-01')
        `),
      ),
    ).rejects.toThrow();
  });

  it("usunięcie pracownika kasuje jego dokumenty (kaskada)", async () => {
    const empId = await createEmployee(ids.A, { fullName: "Do usunięcia" });
    await createDocument(ids.A, empId);
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`delete from employees where id = ${empId}`),
    );
    const rows = await admin.query("select 1 from employee_documents where employee_id = $1", [
      empId,
    ]);
    expect(rows.rowCount).toBe(0);
  });

  it("pusty label dokumentu – odrzucony", async () => {
    const empId = await createEmployee(ids.A, { fullName: "Pusty label" });
    await expectDrizzleError(
      createDocument(ids.A, empId, { label: "   " }),
      CHECK_VIOLATION,
      "employee_documents_label_length",
    );
  });
});
