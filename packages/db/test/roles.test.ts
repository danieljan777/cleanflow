import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupRolesLocked } from "../src/testing.js";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Role i uprawnienia: aplikacja (app) może tylko czytać i zmieniać dane,
 * nigdy struktury – i nie może omijać RLS. Każdy zakaz ma test negatywny,
 * który pokazuje, że ta sama operacja wykonana przez właściciela przechodzi.
 */
const { INSUFFICIENT_PRIVILEGE } = SQLSTATE;

let testDb: TestDatabase;
let owner: pg.Pool;
let app: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  owner = new pg.Pool(testDb.owner);
  app = new pg.Pool(testDb.app);
});

afterAll(async () => {
  await Promise.all([owner.end(), app.end()]);
  await testDb.drop();
});

/**
 * Dokładny zestaw uprawnień app na każdej tabeli. Sprawdzany w OBU ścieżkach nadawania:
 * - świeża baza: setupRoles przed migracjami → tabele dostają uprawnienia z ALTER DEFAULT PRIVILEGES,
 * - istniejące tabele: ponowne setupRoles → GRANT ... ON ALL TABLES.
 */
async function appTablePrivileges(): Promise<{ table_name: string; privileges: string }[]> {
  const { rows } = await owner.query<{ table_name: string; privileges: string }>(
    `select table_name, string_agg(privilege_type, ',' order by privilege_type) as privileges
     from information_schema.role_table_grants
     where grantee = $1 and table_schema = 'public'
     group by table_name order by table_name`,
    [testDb.app.user],
  );
  return rows;
}

const EXPECTED_PRIVILEGES = [
  "client_sites",
  "clients",
  "employee_documents",
  "employees",
  "invoice_lines",
  "invoice_number_counters",
  "invoice_series",
  "invoice_vat_summary",
  "invoices",
  "jobs",
  "memberships",
  "services",
  "tenants",
  "users",
].map((table_name) => ({
  table_name,
  privileges: "DELETE,INSERT,SELECT,UPDATE",
}));

describe("dokładny zestaw uprawnień app – świeża baza", () => {
  // Musi być PIERWSZY: później blok „idempotencja” ponownie uruchamia setupRoles.
  it("uprawnienia domyślne (tabele z migracji po setupRoles): tylko DELETE, INSERT, SELECT, UPDATE", async () => {
    expect(await appTablePrivileges()).toEqual(EXPECTED_PRIVILEGES);
  });
});

describe("atrybuty ról", () => {
  it("owner i app nie są superużytkownikami i nie omijają RLS", async () => {
    const { rows } = await owner.query<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
    }>(
      `select rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
       from pg_roles where rolname = any($1) order by rolname`,
      [[testDb.owner.user, testDb.app.user]],
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r, r.rolname).toMatchObject({
        rolsuper: false,
        rolbypassrls: false,
        rolcreatedb: false,
        rolcreaterole: false,
      });
    }
  });

  it("aplikacja łączy się jako app", async () => {
    const { rows } = await app.query<{ current_user: string }>("select current_user");
    expect(rows[0]?.current_user).toBe(testDb.app.user);
  });
});

describe("własność obiektów", () => {
  it("baza i wszystkie tabele należą do owner", async () => {
    const dbOwner = await owner.query<{ owner: string }>(
      `select pg_get_userbyid(datdba) as owner from pg_database where datname = current_database()`,
    );
    expect(dbOwner.rows[0]?.owner).toBe(testDb.owner.user);

    const tables = await owner.query<{ tableowner: string }>(
      `select distinct tableowner from pg_tables where schemaname in ('public', 'drizzle')`,
    );
    expect(tables.rows).toEqual([{ tableowner: testDb.owner.user }]);
  });
});

describe("uprawnienia app: dane – tak", () => {
  it("INSERT, SELECT, UPDATE, DELETE działają (w kontekście firmy – tabele są pod RLS)", async () => {
    const client = await app.connect();
    try {
      await client.query("begin");
      const tenantId = randomUUID();
      const userId = randomUUID();
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
      await client.query(`insert into tenants (id, name) values ($1, 'Test CRUD')`, [tenantId]);
      await client.query(`insert into users (id, email, full_name) values ($1, 'crud@x.pl', 'C')`, [
        userId,
      ]);
      await client.query(
        `insert into memberships (tenant_id, user_id, role) values ($1, $2, 'worker')`,
        [tenantId, userId],
      );
      const upd = await client.query(`update memberships set role = 'manager' where user_id = $1`, [
        userId,
      ]);
      expect(upd.rowCount).toBe(1);
      const sel = await client.query<{ role: string }>(
        `select role from memberships where user_id = $1`,
        [userId],
      );
      expect(sel.rows[0]?.role).toBe("manager");
      const del = await client.query(`delete from memberships where user_id = $1`, [userId]);
      expect(del.rowCount).toBe(1);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});

describe("uprawnienia app: struktura – nie", () => {
  const forbidden: [string, string][] = [
    ["CREATE TABLE", "create table public.wlamanie (id int)"],
    ["DROP TABLE", "drop table tenants"],
    ["ALTER TABLE", "alter table tenants add column wlamanie int"],
    ["TRUNCATE", "truncate tenants cascade"],
    ["wyłączenie RLS", "alter table tenants disable row level security"],
    ["odczyt historii migracji", "select * from drizzle.__drizzle_migrations"],
  ];

  it.each(forbidden)("%s – odrzucone (42501)", async (_opis, sql) => {
    await expectPgError(app.query(sql), INSUFFICIENT_PRIVILEGE);
  });

  it("test negatywny: te same CREATE/ALTER jako owner przechodzą (zakaz wynika z uprawnień, nie ze składni)", async () => {
    await owner.query("create table public.kontrola_skladni (id int)");
    await owner.query("alter table public.kontrola_skladni add column x int");
    await owner.query("drop table public.kontrola_skladni");
  });
});

describe("uprawnienia domyślne", () => {
  it("nowa tabela utworzona przez owner jest od razu dostępna dla app – bez ręcznego GRANT", async () => {
    await owner.query(
      "create table public.przyszla_tabela (id int generated always as identity, x text)",
    );
    try {
      await app.query("insert into public.przyszla_tabela (x) values ('ok')");
      const r = await app.query("select x from public.przyszla_tabela");
      expect(r.rows).toEqual([{ x: "ok" }]);
      // …ale nadal bez prawa do jej usunięcia
      await expectPgError(app.query("drop table public.przyszla_tabela"), INSUFFICIENT_PRIVILEGE);
    } finally {
      await owner.query("drop table public.przyszla_tabela");
    }
  });
});

describe("idempotencja", () => {
  it("ponowne setupRoles nie zgłasza błędu i nie zmienia uprawnień", async () => {
    await setupRolesLocked(testDb.admin, testDb.owner, testDb.app);
    const r = await app.query<{ n: string }>("select count(*) as n from tenants");
    expect(r.rows).toHaveLength(1);
    await expectPgError(app.query("drop table tenants"), INSUFFICIENT_PRIVILEGE);
  });
});

describe("dokładny zestaw uprawnień app – istniejące tabele", () => {
  it("GRANT ON ALL TABLES (ponowne setupRoles na istniejących tabelach): to samo", async () => {
    await setupRolesLocked(testDb.admin, testDb.owner, testDb.app);
    expect(await appTablePrivileges()).toEqual(EXPECTED_PRIVILEGES);
  });

  it("ponowne setupRoles odbiera uprawnienia nadane ręcznie ponad wzorzec", async () => {
    await owner.query(`grant truncate, references on tenants to ${testDb.app.user}`);
    expect((await appTablePrivileges()).find((t) => t.table_name === "tenants")?.privileges).toBe(
      "DELETE,INSERT,REFERENCES,SELECT,TRUNCATE,UPDATE",
    );
    await setupRolesLocked(testDb.admin, testDb.owner, testDb.app);
    expect(await appTablePrivileges()).toEqual(EXPECTED_PRIVILEGES);
  });
});

describe("równoległe setupRoles (wyścig na rolach wspólnych dla serwera)", () => {
  // Regresja flaka „tuple concurrently updated”: role są wspólne dla całego serwera, więc równoległe
  // ALTER ROLE bez blokady się zderzają. Przez `setupRolesLocked` mają się szeregować bez błędu.
  it("8 równoległych wywołań nie zgłasza błędu i zostawia wzorcowe uprawnienia", async () => {
    await Promise.all(
      Array.from({ length: 8 }, () => setupRolesLocked(testDb.admin, testDb.owner, testDb.app)),
    );
    expect(await appTablePrivileges()).toEqual(EXPECTED_PRIVILEGES);
  }, 30_000);
});
