import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InvalidTenantIdError, withTenant } from "../src/tenant.js";
import { createTestDatabase, type TestDatabase } from "./helpers.js";

/**
 * Izolacja danych firm (RLS). Firmy A i B; osoby: uA (A), uB (B), uAB (księgowa w A i B).
 * Dane wstawia admin (superużytkownik omija RLS); testy łączą się jako app – tak jak API.
 */
let testDb: TestDatabase;
let admin: pg.Pool;
let appPool: pg.Pool;
let app: ReturnType<typeof drizzle>;

const ids = { A: "", B: "", uA: "", uB: "", uAB: "" };

/** Zwraca wiersze zapytania wykonanego w kontekście firmy. */
async function inTenant<T extends Record<string, unknown>>(tenantId: string, query: string) {
  return withTenant(app, tenantId, async (tx) => (await tx.execute<T>(sql.raw(query))).rows);
}

/** Zwraca liczbę wierszy zmienionych przez zapytanie wykonane w kontekście firmy. */
async function affected(tenantId: string, query: string): Promise<number | null> {
  return withTenant(app, tenantId, async (tx) => (await tx.execute(sql.raw(query))).rowCount);
}

/** Oczekuje odrzucenia przez politykę RLS (SQLSTATE 42501, „row-level security”). */
async function expectRlsViolation(promise: Promise<unknown>): Promise<void> {
  const err: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "operacja powinna zostać odrzucona przez RLS").not.toBeNull();
  // drizzle opakowuje błąd sterownika – właściwy błąd PostgreSQL jest w `cause`.
  const pgErr = (err instanceof pg.DatabaseError ? err : (err as { cause?: unknown }).cause) as
    pg.DatabaseError | undefined;
  expect(pgErr).toBeInstanceOf(pg.DatabaseError);
  expect(pgErr?.code).toBe("42501");
  expect(pgErr?.message).toContain("row-level security");
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  appPool = new pg.Pool({ ...testDb.app, max: 5 });
  app = drizzle(appPool);

  const one = async (q: string, params: unknown[] = []) =>
    (await admin.query<{ id: string }>(q, params)).rows[0]?.id ?? "";
  ids.A = await one(`insert into tenants (name) values ('Firma A') returning id`);
  ids.B = await one(`insert into tenants (name) values ('Firma B') returning id`);
  ids.uA = await one(`insert into users (email, full_name) values ('a@x.pl', 'A') returning id`);
  ids.uB = await one(`insert into users (email, full_name) values ('b@x.pl', 'B') returning id`);
  ids.uAB = await one(
    `insert into users (email, full_name) values ('ab@x.pl', 'Księgowa') returning id`,
  );
  await admin.query(
    `insert into memberships (tenant_id, user_id, role) values
       ($1, $3, 'owner'), ($2, $4, 'owner'), ($1, $5, 'accountant'), ($2, $5, 'accountant')`,
    [ids.A, ids.B, ids.uA, ids.uB, ids.uAB],
  );
});

afterAll(async () => {
  await Promise.all([admin.end(), appPool.end()]);
  await testDb.drop();
});

describe("brak kontekstu firmy", () => {
  it.each(["tenants", "memberships", "users"])("%s: 0 wierszy, bez błędu", async (table) => {
    const r = await appPool.query(`select * from ${table}`);
    expect(r.rowCount).toBe(0);
  });

  it("dodanie osoby bez kontekstu – odrzucone", async () => {
    await expectRlsViolation(
      appPool.query(`insert into users (email, full_name) values ('anon@x.pl', 'Anonim')`),
    );
  });
});

describe("odczyt w kontekście firmy A", () => {
  it("widzi wyłącznie firmę A", async () => {
    const rows = await inTenant<{ id: string }>(ids.A, "select id from tenants");
    expect(rows).toEqual([{ id: ids.A }]);
  });

  it("widzi wyłącznie członkostwa firmy A", async () => {
    const rows = await inTenant<{ tenant_id: string }>(ids.A, "select tenant_id from memberships");
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.tenant_id === ids.A)).toBe(true);
  });

  it("widzi wyłącznie swoich ludzi (uA i księgową), nie widzi uB", async () => {
    const rows = await inTenant<{ email: string }>(ids.A, "select email from users order by email");
    expect(rows.map((r) => r.email)).toEqual(["a@x.pl", "ab@x.pl"]);
  });

  it("nie odczyta firmy B nawet po jej id", async () => {
    const rows = await inTenant(ids.A, `select * from tenants where id = '${ids.B}'`);
    expect(rows).toHaveLength(0);
  });
});

describe("firma A nie zmieni danych firmy B", () => {
  it("UPDATE i DELETE na danych B dotyczą 0 wierszy, a dane B są nietknięte", async () => {
    expect(
      await affected(ids.A, `update tenants set name = 'Przejęta' where id = '${ids.B}'`),
    ).toBe(0);
    expect(await affected(ids.A, `delete from memberships where tenant_id = '${ids.B}'`)).toBe(0);

    const b = await admin.query(`select name from tenants where id = $1`, [ids.B]);
    expect(b.rows[0]).toEqual({ name: "Firma B" });
    const bm = await admin.query(`select 1 from memberships where tenant_id = $1`, [ids.B]);
    expect(bm.rowCount).toBe(2);
  });

  it("INSERT członkostwa z tenant_id firmy B – odrzucony", async () => {
    await expectRlsViolation(
      affected(
        ids.A,
        `insert into memberships (tenant_id, user_id, role) values ('${ids.B}', '${ids.uA}', 'worker')`,
      ),
    );
  });

  it("przeniesienie własnego członkostwa do firmy B (UPDATE tenant_id) – odrzucone", async () => {
    await expectRlsViolation(
      affected(
        ids.A,
        `update memberships set tenant_id = '${ids.B}' where user_id = '${ids.uA}' and tenant_id = '${ids.A}'`,
      ),
    );
  });

  it("przeniesienie bez WHERE – odrzucone przez samo WITH CHECK", async () => {
    // UPDATE z WHERE wymaga prawa odczytu, więc PostgreSQL sprawdza nowy wiersz także polityką
    // SELECT (druga warstwa ochrony). Bez WHERE zostaje wyłącznie WITH CHECK – ten test pilnuje jego.
    await expectRlsViolation(affected(ids.A, `update memberships set tenant_id = '${ids.B}'`));
  });
});

describe("operacje bez polityki dotyczą 0 wierszy", () => {
  it("firma nie usunie samej siebie", async () => {
    expect(await affected(ids.A, `delete from tenants where id = '${ids.A}'`)).toBe(0);
    const r = await admin.query(`select 1 from tenants where id = $1`, [ids.A]);
    expect(r.rowCount).toBe(1);
  });

  it("firma nie zmieni ani nie usunie osoby (także własnego pracownika)", async () => {
    expect(await affected(ids.A, `update users set full_name = 'X' where id = '${ids.uA}'`)).toBe(
      0,
    );
    expect(await affected(ids.A, `delete from users where id = '${ids.uA}'`)).toBe(0);
    // Księgowa należy też do B – A nie może zmienić tego, co widzi B.
    expect(await affected(ids.A, `update users set full_name = 'X' where id = '${ids.uAB}'`)).toBe(
      0,
    );
  });
});

describe("wzorce zapisu wymuszone przez RLS", () => {
  it("dodanie osoby: ID z aplikacji, INSERT bez RETURNING, potem członkostwo → osoba widoczna", async () => {
    const id = randomUUID();
    await withTenant(app, ids.A, async (tx) => {
      await tx.execute(
        sql`insert into users (id, email, full_name) values (${id}, 'nowy@x.pl', 'Nowy')`,
      );
      await tx.execute(
        sql`insert into memberships (tenant_id, user_id, role) values (${ids.A}, ${id}, 'worker')`,
      );
    });
    const rows = await inTenant(ids.A, `select 1 from users where id = '${id}'`);
    expect(rows).toHaveLength(1);
  });

  it("INSERT osoby z RETURNING – odrzucony (RETURNING podlega polityce SELECT)", async () => {
    await expectRlsViolation(
      inTenant(
        ids.A,
        `insert into users (email, full_name) values ('returning@x.pl', 'R') returning id`,
      ),
    );
  });

  it("rejestracja firmy: kontekst = nowe ID, potem INSERT → działa", async () => {
    const id = randomUUID();
    await withTenant(app, id, async (tx) => {
      await tx.execute(sql`insert into tenants (id, name) values (${id}, 'Nowa firma')`);
    });
    expect(await inTenant(id, "select name from tenants")).toEqual([{ name: "Nowa firma" }]);
  });

  it("utworzenie innej firmy z kontekstu A – odrzucone", async () => {
    await expectRlsViolation(
      affected(ids.A, `insert into tenants (id, name) values ('${randomUUID()}', 'Obca')`),
    );
  });
});

describe("kontekst nie wycieka", () => {
  it("po withTenant to samo połączenie bez kontekstu widzi 0 wierszy we wszystkich tabelach", async () => {
    // Pula z 1 połączeniem gwarantuje, że sprawdzamy połączenie UŻYTE wcześniej przez withTenant –
    // tylko na takim zmienna ma wartość '' (na nowym połączeniu nie istnieje i daje NULL).
    const single = new pg.Pool({ ...testDb.app, max: 1 });
    try {
      await withTenant(drizzle(single), ids.A, async (tx) => {
        const r = await tx.execute(sql`select 1 from tenants`);
        expect(r.rowCount).toBe(1);
      });
      const after = await single.query<{ setting: string | null }>(
        "select current_setting('app.tenant_id', true) as setting",
      );
      // Pułapka: po SET LOCAL zmienna wraca do pustego tekstu, nie do NULL – stąd nullif w funkcji.
      expect(after.rows[0]?.setting).toBe("");
      for (const table of ["tenants", "memberships", "users"]) {
        const r = await single.query(`select 1 from ${table}`);
        expect(r.rowCount, table).toBe(0);
      }
    } finally {
      await single.end();
    }
  });

  it("50 równoległych transakcji A/B na puli 5 połączeń – każda widzi tylko swoją firmę", async () => {
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => {
        const tenant = i % 2 === 0 ? ids.A : ids.B;
        return withTenant(app, tenant, async (tx) => {
          await tx.execute(sql`select pg_sleep(0.005)`); // wymusza przeplot transakcji
          const rows = (await tx.execute<{ id: string }>(sql`select id from tenants`)).rows;
          return { tenant, seen: rows.map((r) => r.id) };
        });
      }),
    );
    for (const r of results) expect(r.seen).toEqual([r.tenant]);
  });
});

describe("withTenant – walidacja", () => {
  it.each(["", "nie-uuid", "x'; drop table tenants; --", `${randomUUID()} `])(
    "odrzuca %j przed wysłaniem zapytania",
    async (bad) => {
      let called = false;
      await expect(
        withTenant(app, bad, () => {
          called = true;
          return Promise.resolve();
        }),
      ).rejects.toThrow(InvalidTenantIdError);
      expect(called).toBe(false);
    },
  );
});

describe("FORCE ROW LEVEL SECURITY", () => {
  it("właściciel tabel bez kontekstu też widzi 0 wierszy; omija RLS wyłącznie superużytkownik", async () => {
    const owner = new pg.Pool(testDb.owner);
    try {
      expect((await owner.query("select 1 from tenants")).rowCount).toBe(0);
    } finally {
      await owner.end();
    }
    expect((await admin.query("select 1 from tenants")).rowCount).toBeGreaterThanOrEqual(2);
  });
});

/** Tabele firmowe (z tenant_id) oraz tenants i users, którym brakuje RLS, FORCE lub polityk. */
async function tenantTablesWithoutRls(): Promise<string[]> {
  const { rows } = await admin.query<{ relname: string }>(`
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and (c.relname in ('tenants', 'users') or exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped))
      and (not c.relrowsecurity or not c.relforcerowsecurity
           or not exists (select 1 from pg_policy p where p.polrelid = c.oid))
    order by c.relname`);
  return rows.map((r) => r.relname);
}

describe("strażnik: każda tabela firmowa ma RLS", () => {
  it("brak tabel z tenant_id bez ENABLE + FORCE RLS i polityk", async () => {
    expect(await tenantTablesWithoutRls()).toEqual([]);
  });

  it("test negatywny: nowa tabela z tenant_id bez RLS zostaje wykryta", async () => {
    await admin.query("create table public.zapomniana_tabela (tenant_id uuid)");
    try {
      expect(await tenantTablesWithoutRls()).toEqual(["zapomniana_tabela"]);
    } finally {
      await admin.query("drop table public.zapomniana_tabela");
    }
  });
});
