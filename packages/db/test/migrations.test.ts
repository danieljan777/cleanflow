import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, runMigrations } from "../src/migrate.js";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Migracje uruchamiane od zera na jednorazowej bazie (jako owner) – wymaga działającego `docker compose`.
 * Baza testowa jest usuwana w afterAll, także gdy testy nie przejdą.
 */
const PKG_DIR = fileURLToPath(new URL("..", import.meta.url));
const DRIZZLE_KIT = join(PKG_DIR, "node_modules", ".bin", "drizzle-kit");

const { CHECK_VIOLATION, UNIQUE_VIOLATION } = SQLSTATE;

let testDb: TestDatabase;
let db: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  // Testy ograniczeń schematu (CHECK/UNIQUE/FK) – jako admin, który omija RLS;
  // izolację firm sprawdza osobno rls.test.ts.
  db = new pg.Pool(testDb.admin);
});

afterAll(async () => {
  await db.end();
  await testDb.drop();
});

describe("migracje od zera", () => {
  it("tworzą tabele tenants, users, memberships z oczekiwanymi kolumnami", async () => {
    const { rows } = await db.query<{ table_name: string; columns: string }>(`
      select table_name, string_agg(column_name, ',' order by column_name) as columns
      from information_schema.columns
      where table_schema = 'public'
      group by table_name order by table_name`);
    expect(rows).toEqual([
      {
        table_name: "client_sites",
        columns:
          "access_notes,address,client_id,created_at,geocode_accuracy,geocode_source,geocoded_at,id,label,latitude,longitude,tenant_id,updated_at",
      },
      {
        table_name: "clients",
        columns: "created_at,email,id,kind,name,nip,notes,phone,tenant_id,updated_at",
      },
      {
        table_name: "employee_documents",
        columns: "created_at,employee_id,expires_at,id,label,notes,tenant_id,updated_at",
      },
      {
        table_name: "employees",
        columns:
          "active,created_at,email,employment_type,full_name,id,languages,notes,phone,qualifications,rate_cents,rate_type,tenant_id,updated_at",
      },
      {
        table_name: "invoice_lines",
        columns:
          "created_at,id,invoice_id,name,net_cents,position,quantity_milli,tenant_id,unit,unit_price_cents,vat_rate",
      },
      {
        table_name: "invoice_number_counters",
        columns: "last_number,period_key,series_id,tenant_id",
      },
      {
        table_name: "invoice_series",
        columns: "created_at,id,is_default,name,pattern,reset_period,tenant_id,updated_at",
      },
      {
        table_name: "invoice_vat_summary",
        columns: "invoice_id,net_cents,rate,tenant_id,vat_cents",
      },
      {
        table_name: "invoices",
        columns:
          "bank_account,buyer_address_l1,buyer_address_l2,buyer_name,buyer_nip,client_id,created_at,exemption_basis,id,issue_date,issued_at,kind,notes,number,payment_due_date,payment_form,period_from,period_to,sale_date,seller_address_l1,seller_address_l2,seller_name,seller_nip,seller_vat_status,series_id,status,tenant_id,total_gross_cents,total_net_cents,total_vat_cents,updated_at",
      },
      {
        table_name: "jobs",
        columns:
          "checklist,client_id,created_at,duration_minutes,employee_id,id,notes,price_cents,scheduled_at,service_id,site_id,status,tenant_id,updated_at",
      },
      { table_name: "memberships", columns: "created_at,role,tenant_id,user_id" },
      {
        table_name: "services",
        columns:
          "base_price_cents,created_at,default_checklist,id,name,norm_minutes,tenant_id,unit,updated_at",
      },
      {
        table_name: "tenants",
        columns:
          "address_line1,address_line2,bank_account,created_at,id,is_demo,name,nip,plan,updated_at,vat_exemption_basis,vat_status",
      },
      { table_name: "users", columns: "created_at,email,full_name,id,locale,updated_at" },
    ]);
  });

  it("są idempotentne – ponowne uruchomienie nic nie zmienia", async () => {
    const count = async () =>
      (await db.query<{ n: string }>("select count(*) as n from drizzle.__drizzle_migrations"))
        .rows[0]?.n;
    const before = await count();
    await runMigrations(testDb.owner);
    expect(await count()).toBe(before);
  });
});

describe("tenants", () => {
  it("nadaje identyfikatory UUIDv7 i wartości domyślne", async () => {
    const { rows } = await db.query<{ version: number; plan: string; is_demo: boolean }>(
      `insert into tenants (name, nip) values ('Lśniący Dom', '5260250274')
       returning uuid_extract_version(id) as version, plan, is_demo`,
    );
    expect(rows[0]).toEqual({ version: 7, plan: "start", is_demo: false });
  });

  it("odrzuca NIP w złym formacie", async () => {
    await expectPgError(
      db.query(`insert into tenants (name, nip) values ('Zły NIP', 'abc')`),
      CHECK_VIOLATION,
      "tenants_nip_format",
    );
  });

  it("odrzuca zdublowany NIP", async () => {
    await db.query(`insert into tenants (name, nip) values ('Firma A', '1111111111')`);
    await expectPgError(
      db.query(`insert into tenants (name, nip) values ('Firma B', '1111111111')`),
      UNIQUE_VIOLATION,
      "tenants_nip_unique",
    );
  });

  it("pozwala na wiele firm bez NIP-u", async () => {
    await db.query(`insert into tenants (name) values ('Bez NIP 1'), ('Bez NIP 2')`);
  });

  it("odrzuca nieznany pakiet i pustą nazwę", async () => {
    await expectPgError(
      db.query(`insert into tenants (name, plan) values ('X', 'premium')`),
      CHECK_VIOLATION,
      "tenants_plan_valid",
    );
    await expectPgError(
      db.query(`insert into tenants (name) values ('   ')`),
      CHECK_VIOLATION,
      "tenants_name_length",
    );
  });
});

describe("users", () => {
  it("traktuje e-mail bez względu na wielkość liter", async () => {
    await db.query(`insert into users (email, full_name) values ('jan@example.pl', 'Jan')`);
    await expectPgError(
      db.query(`insert into users (email, full_name) values ('Jan@Example.PL', 'Jan 2')`),
      UNIQUE_VIOLATION,
      "users_email_lower_unique",
    );
  });

  it("odrzuca niepoprawny e-mail i nieobsługiwany język", async () => {
    await expectPgError(
      db.query(`insert into users (email, full_name) values ('bez-malpy', 'X')`),
      CHECK_VIOLATION,
      "users_email_format",
    );
    await expectPgError(
      db.query(`insert into users (email, full_name, locale) values ('a@b.pl', 'X', 'de')`),
      CHECK_VIOLATION,
      "users_locale_valid",
    );
  });
});

describe("memberships", () => {
  async function tenantAndUser(suffix: string) {
    const t = await db.query<{ id: string }>(
      `insert into tenants (name) values ($1) returning id`,
      [`Firma ${suffix}`],
    );
    const u = await db.query<{ id: string }>(
      `insert into users (email, full_name) values ($1, $2) returning id`,
      [`${suffix}@example.pl`, `Osoba ${suffix}`],
    );
    return { tenantId: t.rows[0]?.id, userId: u.rows[0]?.id };
  }

  it("odrzuca nieznaną rolę", async () => {
    const { tenantId, userId } = await tenantAndUser("rola");
    await expectPgError(
      db.query(`insert into memberships (tenant_id, user_id, role) values ($1, $2, 'admin')`, [
        tenantId,
        userId,
      ]),
      CHECK_VIOLATION,
      "memberships_role_valid",
    );
  });

  it("usunięcie firmy usuwa jej członkostwa, ale nie osoby", async () => {
    const { tenantId, userId } = await tenantAndUser("kaskada");
    await db.query(`insert into memberships (tenant_id, user_id, role) values ($1, $2, 'owner')`, [
      tenantId,
      userId,
    ]);
    await db.query(`delete from tenants where id = $1`, [tenantId]);

    const m = await db.query(`select 1 from memberships where user_id = $1`, [userId]);
    const u = await db.query(`select 1 from users where id = $1`, [userId]);
    expect(m.rowCount).toBe(0);
    expect(u.rowCount).toBe(1);
  });
});

describe("zgodność schematu z migracjami", () => {
  it("drizzle-kit check: historia migracji jest spójna", () => {
    execFileSync(DRIZZLE_KIT, ["check"], { cwd: PKG_DIR, stdio: "pipe" });
  });

  it("schemat w kodzie nie różni się od zacommitowanych migracji", () => {
    // Generowanie na KOPII katalogu – gdyby była różnica, powstałby nowy plik, a repo zostaje nietknięte.
    // Ścieżka musi być względna: drizzle-kit dokleja „./” do wartości `out` (ścieżka bezwzględna
    // kończy się cichym ENOENT i kodem 0 – test przeszedłby, niczego nie sprawdzając).
    const tmp = mkdtempSync(join(PKG_DIR, ".drift-"));
    const tmpRelative = relative(PKG_DIR, tmp);
    try {
      cpSync(MIGRATIONS_DIR, tmp, { recursive: true });
      const before = readdirSync(tmp, { recursive: true }).sort();
      const out = execFileSync(DRIZZLE_KIT, ["generate"], {
        cwd: PKG_DIR,
        env: { ...process.env, DRIZZLE_OUT: tmpRelative },
        encoding: "utf8",
        stdio: "pipe",
      });
      const after = readdirSync(tmp, { recursive: true }).sort();
      expect(out, "drizzle-kit nie potwierdził braku zmian").toContain("No schema changes");
      expect(after, `drizzle-kit wykrył zmiany:\n${out}`).toEqual(before);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
