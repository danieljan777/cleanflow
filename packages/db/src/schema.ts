import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Konwencje:
 * - identyfikatory: UUIDv7 (natywne `uuidv7()` w PostgreSQL 18) – rosnące w czasie, przyjazne indeksom;
 * - czas: `timestamptz`, zapis w UTC, strefa Europe/Warsaw dopiero przy wyświetlaniu;
 * - wartości słownikowe: `text` + CHECK (łatwo zmienić migracją), etykiety PL w tłumaczeniach.
 *
 * IZOLACJA FIRM (RLS) jest zdefiniowana w migracji `migrations/0001_rls.sql`, nie tutaj
 * (drizzle-kit nie obsługuje FORCE ROW LEVEL SECURITY). Każda nowa tabela z kolumną `tenant_id`
 * MUSI dostać RLS w swojej migracji – pilnuje tego test „strażnik” w `test/rls.test.ts`.
 */

const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`uuidv7()`);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Lista wartości do klauzuli SQL `IN (...)` – źródłem prawdy jest tablica w TypeScript. */
const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v.replaceAll("'", "''")}'`).join(", "));

export const PLANS = ["start", "biznes", "pro"] as const;
export type Plan = (typeof PLANS)[number];

export const LOCALES = ["pl", "uk", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export const ROLES = ["owner", "manager", "team_leader", "worker", "accountant"] as const;
export type Role = (typeof ROLES)[number];

/** Firma korzystająca z CleanFlow (najemca w modelu multi-tenant). */
export const tenants = pgTable(
  "tenants",
  {
    id: id(),
    name: text("name").notNull(),
    /** 10 cyfr bez separatorów; sumę kontrolną weryfikuje aplikacja (`isValidNip`). */
    nip: text("nip"),
    plan: text("plan", { enum: PLANS }).notNull().default("start"),
    /** Konto demo: integracje zewnętrzne (KSeF, SMS, płatności) zawsze w trybie atrapy. */
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check("tenants_name_length", sql`length(btrim(name)) between 1 and 200`),
    check("tenants_nip_format", sql`nip ~ '^[0-9]{10}$'`),
    check("tenants_plan_valid", sql`plan in (${sqlList(PLANS)})`),
    uniqueIndex("tenants_nip_unique").on(sql`nip`),
  ],
);

/** Osoba z kontem. Globalna – jedna osoba może należeć do wielu firm (np. biuro rachunkowe). */
export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    locale: text("locale", { enum: LOCALES }).notNull().default("pl"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    // Unikalność bez względu na wielkość liter: Jan@x.pl i jan@x.pl to ten sam adres.
    uniqueIndex("users_email_lower_unique").on(sql`lower(email)`),
    check("users_email_format", sql`email ~ '^[^@[:space:]]+@[^@[:space:]]+$'`),
    check("users_full_name_length", sql`length(btrim(full_name)) between 1 and 200`),
    check("users_locale_valid", sql`locale in (${sqlList(LOCALES)})`),
  ],
);

/** Przynależność osoby do firmy wraz z rolą. */
export const memberships = pgTable(
  "memberships",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ROLES }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId] }),
    // Klucz główny zaczyna się od tenant_id; to zapytanie „do jakich firm należy osoba?”.
    index("memberships_user_id_idx").on(t.userId),
    check("memberships_role_valid", sql`role in (${sqlList(ROLES)})`),
  ],
);
