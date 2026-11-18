import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../src/tenant.js";
import { createTestDatabase, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Krok 1 (Etap 2 – CRM): klienci i obiekty. Izolacja firm przez RLS (wzorzec `rls.test.ts`),
 * tu dodatkowo: CHECK na kind/NIP/e-mail i poprawność FK client_sites.client_id → clients.id
 * w obrębie RLS (firma A nie podłączy obiektu do klienta firmy B, bo w jej kontekście
 * klient B jest niewidoczny – FK samo nie wystarczy, liczy się RLS na insercie).
 */
let testDb: TestDatabase;
let admin: pg.Pool;
let appPool: pg.Pool;
let app: ReturnType<typeof drizzle>;
const { CHECK_VIOLATION } = SQLSTATE;

const ids = { A: "", B: "" };

/** Jak expectPgError, ale dla błędów przez Drizzle (tx.execute owija błąd sterownika w `.cause`). */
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

async function createClient(
  tenantId: string,
  fields: { kind?: string; name?: string; nip?: string | null; email?: string | null } = {},
): Promise<string> {
  const id = randomUUID();
  await withTenant(app, tenantId, (tx) =>
    tx.execute(sql`
      insert into clients (id, tenant_id, kind, name, nip, email)
      values (
        ${id}, ${tenantId}, ${fields.kind ?? "individual"}, ${fields.name ?? "Jan Testowy"},
        ${fields.nip ?? null}, ${fields.email ?? null}
      )
    `),
  );
  return id;
}

describe("izolacja firm", () => {
  it("firma A widzi tylko swoich klientów", async () => {
    const a = await createClient(ids.A, { name: "Klient A" });
    await createClient(ids.B, { name: "Klient B" });
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) => (await tx.execute<{ id: string }>(sql`select id from clients`)).rows,
    );
    expect(rows.map((r) => r.id)).toEqual([a]);
  });

  it("firma A nie podłączy obiektu do klienta firmy B (RLS na insercie, nie tylko FK)", async () => {
    const clientB = await createClient(ids.B, { name: "Klient B2" });
    await expect(
      withTenant(app, ids.A, (tx) =>
        tx.execute(sql`
          insert into client_sites (tenant_id, client_id, label, address)
          values (${ids.A}, ${clientB}, 'Obiekt', 'ul. Testowa 1')
        `),
      ),
    ).rejects.toThrow();
  });

  it("obiekt własnego klienta – działa i jest widoczny", async () => {
    const clientA = await createClient(ids.A, { name: "Klient A2" });
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`
        insert into client_sites (tenant_id, client_id, label, address)
        values (${ids.A}, ${clientA}, 'Biuro', 'ul. Kwiatowa 5')
      `),
    );
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) => (await tx.execute<{ label: string }>(sql`select label from client_sites`)).rows,
    );
    expect(rows.map((r) => r.label)).toContain("Biuro");
  });

  it("usunięcie klienta kasuje jego obiekty (ON DELETE CASCADE)", async () => {
    const clientA = await createClient(ids.A, { name: "Do usunięcia" });
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`
        insert into client_sites (tenant_id, client_id, label, address)
        values (${ids.A}, ${clientA}, 'Magazyn', 'ul. Składowa 1')
      `),
    );
    await withTenant(app, ids.A, (tx) =>
      tx.execute(sql`delete from clients where id = ${clientA}`),
    );
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (await tx.execute(sql`select 1 from client_sites where client_id = ${clientA}`)).rows,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("ograniczenia danych (CHECK)", () => {
  it("klient indywidualny z NIP – odrzucony", async () => {
    await expectDrizzleError(
      createClient(ids.A, { kind: "individual", nip: "1234567890" }),
      CHECK_VIOLATION,
      "clients_nip_only_company",
    );
  });

  it("klient firmowy z poprawnym formatem NIP – działa", async () => {
    const id = await createClient(ids.A, {
      kind: "company",
      name: "ACME sp. z o.o.",
      nip: "1234567890",
    });
    expect(id).toBeTruthy();
  });

  it("NIP nie 10 cyfr – odrzucony", async () => {
    await expectDrizzleError(
      createClient(ids.A, { kind: "company", nip: "123" }),
      CHECK_VIOLATION,
      "clients_nip_format",
    );
  });

  it("nieprawidłowy e-mail – odrzucony", async () => {
    await expectDrizzleError(
      createClient(ids.A, { email: "nie-email" }),
      CHECK_VIOLATION,
      "clients_email_format",
    );
  });

  it("pusta nazwa – odrzucona", async () => {
    await expectDrizzleError(
      createClient(ids.A, { name: "   " }),
      CHECK_VIOLATION,
      "clients_name_length",
    );
  });

  it("nieznany `kind` – odrzucony", async () => {
    await expectDrizzleError(
      createClient(ids.A, { kind: "firma" }),
      CHECK_VIOLATION,
      "clients_kind_valid",
    );
  });
});
