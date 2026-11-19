import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../src/tenant.js";
import { createTestDatabase, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Krok 3 (Etap 2 – katalog usług). Izolacja firm przez RLS (wzorzec `clients.test.ts`),
 * tu dodatkowo: CHECK na jednostkę/cenę/normę czasową i domyślną listę czynności (text[]).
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

async function createService(
  tenantId: string,
  fields: {
    name?: string;
    unit?: string;
    basePriceCents?: number;
    normMinutes?: number | null;
    checklist?: string[];
  } = {},
): Promise<string> {
  const id = randomUUID();
  const checklist = fields.checklist ?? [];
  // `sql` traktuje interpolowaną tablicę jako listę do IN (...), nie jako wartość tablicową –
  // literał ARRAY[...] budujemy ręcznie (ten sam wzorzec co services.service.ts w API).
  const checklistLiteral =
    checklist.length === 0
      ? sql`'{}'::text[]`
      : sql`ARRAY[${sql.join(
          checklist.map((item) => sql`${item}`),
          sql`, `,
        )}]::text[]`;
  await withTenant(app, tenantId, (tx) =>
    tx.execute(sql`
      insert into services (id, tenant_id, name, unit, base_price_cents, norm_minutes, default_checklist)
      values (
        ${id}, ${tenantId}, ${fields.name ?? "Mycie okien"}, ${fields.unit ?? "okno"},
        ${fields.basePriceCents ?? 1500}, ${fields.normMinutes ?? null},
        ${checklistLiteral}
      )
    `),
  );
  return id;
}

describe("izolacja firm", () => {
  it("firma A widzi tylko swoje usługi", async () => {
    const a = await createService(ids.A, { name: "Usługa A" });
    await createService(ids.B, { name: "Usługa B" });
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) => (await tx.execute<{ id: string }>(sql`select id from services`)).rows,
    );
    expect(rows.map((r) => r.id)).toEqual([a]);
  });

  it("firma B nie widzi usługi firmy A po ID", async () => {
    const a = await createService(ids.A, { name: "Tylko A" });
    const rows = await withTenant(
      app,
      ids.B,
      async (tx) =>
        (await tx.execute<{ id: string }>(sql`select id from services where id = ${a}`)).rows,
    );
    expect(rows).toHaveLength(0);
  });
});

describe("ograniczenia danych (CHECK)", () => {
  it("poprawna usługa – zapisuje listę czynności w kolejności", async () => {
    const id = await createService(ids.A, {
      name: "Sprzątanie biura",
      unit: "godzina",
      basePriceCents: 8000,
      normMinutes: 120,
      checklist: ["Odkurzyć", "Umyć podłogi", "Opróżnić kosze"],
    });
    const rows = await withTenant(
      app,
      ids.A,
      async (tx) =>
        (
          await tx.execute<{ default_checklist: string[] }>(
            sql`select default_checklist from services where id = ${id}`,
          )
        ).rows,
    );
    expect(rows[0]?.default_checklist).toEqual(["Odkurzyć", "Umyć podłogi", "Opróżnić kosze"]);
  });

  it("nieznana jednostka – odrzucona", async () => {
    await expectDrizzleError(
      createService(ids.A, { unit: "litr" }),
      CHECK_VIOLATION,
      "services_unit_valid",
    );
  });

  it("ujemna cena – odrzucona", async () => {
    await expectDrizzleError(
      createService(ids.A, { basePriceCents: -1 }),
      CHECK_VIOLATION,
      "services_base_price_nonnegative",
    );
  });

  it("norma czasowa = 0 – odrzucona", async () => {
    await expectDrizzleError(
      createService(ids.A, { normMinutes: 0 }),
      CHECK_VIOLATION,
      "services_norm_minutes_positive",
    );
  });

  it("norma czasowa ujemna – odrzucona", async () => {
    await expectDrizzleError(
      createService(ids.A, { normMinutes: -5 }),
      CHECK_VIOLATION,
      "services_norm_minutes_positive",
    );
  });

  it("pusta nazwa – odrzucona", async () => {
    await expectDrizzleError(
      createService(ids.A, { name: "   " }),
      CHECK_VIOLATION,
      "services_name_length",
    );
  });

  it("norma czasowa null (brak) – dozwolona", async () => {
    const id = await createService(ids.A, { normMinutes: null });
    expect(id).toBeTruthy();
  });
});
