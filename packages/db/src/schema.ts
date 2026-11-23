import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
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

export const CLIENT_KINDS = ["individual", "company"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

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

/** Klient firmy – osoba prywatna albo firma (dla firm: NIP, docelowo dociągany z GUS). */
export const clients = pgTable(
  "clients",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CLIENT_KINDS }).notNull(),
    name: text("name").notNull(),
    /** 10 cyfr bez separatorów; tylko dla `kind = 'company'` (jak `tenants.nip`). */
    nip: text("nip"),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("clients_tenant_id_idx").on(t.tenantId),
    // Cel kompozytowego FK z client_sites (client_id, tenant_id) – bez tego RLS na client_sites
    // sprawdza TYLKO jej własny tenant_id, nie weryfikując, że klient należy do tej samej firmy.
    uniqueIndex("clients_tenant_id_id_unique").on(t.tenantId, t.id),
    check("clients_kind_valid", sql`kind in (${sqlList(CLIENT_KINDS)})`),
    check("clients_name_length", sql`length(btrim(name)) between 1 and 200`),
    check("clients_nip_format", sql`nip is null or nip ~ '^[0-9]{10}$'`),
    check("clients_nip_only_company", sql`kind = 'company' or nip is null`),
    check("clients_email_format", sql`email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+$'`),
  ],
);

/** Źródła współrzędnych obiektów (krok 10a); lista rośnie razem z kolejnymi geokoderami. */
export const GEOCODE_SOURCES = ["gugik-uug"] as const;
export type GeocodeSource = (typeof GEOCODE_SOURCES)[number];

/**
 * Obiekt (lokalizacja) klienta – jeden klient może mieć wiele adresów
 * (np. sieć sklepów), każdy z własną instrukcją dostępu.
 */
export const clientSites = pgTable(
  "client_sites",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull(),
    label: text("label").notNull(),
    address: text("address").notNull(),
    /** Kody do alarmu, instrukcja dostępu dla ekipy – nie RODO wrażliwe, ale nie publiczne. */
    accessNotes: text("access_notes"),
    /**
     * Lokalizacja ustalona geokoderem (Etap 2, krok 10a), WGS84. Pięć pól geokodowania to ALBO
     * komplet, ALBO nic (CHECK niżej) – nie ma „współrzędnych bez źródła i dokładności”. Zmiana
     * adresu obiektu zeruje je w całości (patrz `ClientsService.updateSite`), żeby po starym adresie
     * nie zostawała lokalizacja nowego miejsca.
     */
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    /** Dokładność dopasowania zgłoszona przez geokoder, 0–1. */
    geocodeAccuracy: doublePrecision("geocode_accuracy"),
    geocodeSource: text("geocode_source", { enum: GEOCODE_SOURCES }),
    geocodedAt: timestamp("geocoded_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("client_sites_tenant_id_idx").on(t.tenantId),
    index("client_sites_client_id_idx").on(t.clientId),
    // Cel kompozytowego FK z jobs.site_id (ten sam powód co clients_tenant_id_id_unique).
    uniqueIndex("client_sites_tenant_id_id_unique").on(t.tenantId, t.id),
    // Złożony FK (nie sam client_id) – pilnuje, że obiekt wskazuje na klienta Z TEJ SAMEJ firmy.
    // Sam FK na clients.id by tego nie wymusił: istnienie wiersza w clients nie zależy od tenant_id.
    foreignKey({
      columns: [t.clientId, t.tenantId],
      foreignColumns: [clients.id, clients.tenantId],
    }).onDelete("cascade"),
    check("client_sites_label_length", sql`length(btrim(label)) between 1 and 200`),
    check("client_sites_address_length", sql`length(btrim(address)) between 1 and 500`),
    check(
      "client_sites_geocode_complete",
      sql`(latitude is null and longitude is null and geocode_accuracy is null and geocode_source is null and geocoded_at is null)
        or (latitude is not null and longitude is not null and geocode_accuracy is not null and geocode_source is not null and geocoded_at is not null)`,
    ),
    check(
      "client_sites_geocode_range",
      sql`latitude between -90 and 90 and longitude between -180 and 180 and geocode_accuracy between 0 and 1`,
    ),
    check(
      "client_sites_geocode_source_valid",
      sql`geocode_source in (${sqlList(GEOCODE_SOURCES)})`,
    ),
  ],
);

export const SERVICE_UNITS = ["m2", "godzina", "sztuka", "okno"] as const;
export type ServiceUnit = (typeof SERVICE_UNITS)[number];

/**
 * Usługa z katalogu firmy (Etap 2, krok 3). Cena w groszach (liczba całkowita) – unika
 * błędów zaokrągleń zmiennoprzecinkowych; przeliczenie zł↔grosze robi warstwa formularza.
 * Norma czasowa w minutach jest opcjonalna (nie każda usługa ma ustaloną normę na start).
 */
export const services = pgTable(
  "services",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    unit: text("unit", { enum: SERVICE_UNITS }).notNull(),
    basePriceCents: integer("base_price_cents").notNull(),
    normMinutes: integer("norm_minutes"),
    /** Domyślna checklista czynności – kolejność ma znaczenie, kopiowana do zlecenia (Faza 1). */
    defaultChecklist: text("default_checklist")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("services_tenant_id_idx").on(t.tenantId),
    // Cel kompozytowego FK z jobs.service_id (ten sam powód co clients_tenant_id_id_unique).
    uniqueIndex("services_tenant_id_id_unique").on(t.tenantId, t.id),
    check("services_unit_valid", sql`unit in (${sqlList(SERVICE_UNITS)})`),
    check("services_name_length", sql`length(btrim(name)) between 1 and 200`),
    check("services_base_price_nonnegative", sql`base_price_cents >= 0`),
    check("services_norm_minutes_positive", sql`norm_minutes is null or norm_minutes > 0`),
  ],
);

export const EMPLOYMENT_TYPES = ["umowa_o_prace", "zlecenie", "b2b", "inne"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const RATE_TYPES = ["hourly", "piece"] as const;
export type RateType = (typeof RATE_TYPES)[number];

/**
 * Kartoteka pracownika (Etap 2, krok 4). Nie zastępuje systemu kadrowo-płacowego – dostarcza
 * mu gotowych danych (forma zatrudnienia, stawka, kwalifikacje). Login/PWA (Faza 3) dowiąże się
 * później opcjonalną kolumną `user_id`; na razie kartoteka istnieje niezależnie od konta.
 */
export const employees = pgTable(
  "employees",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    employmentType: text("employment_type", { enum: EMPLOYMENT_TYPES }).notNull(),
    rateType: text("rate_type", { enum: RATE_TYPES }).notNull(),
    rateCents: integer("rate_cents").notNull(),
    /** Np. „praca na wysokości”, „maszyny czyszczące” – wolny tekst, bez słownika na start. */
    qualifications: text("qualifications")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    languages: text("languages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    phone: text("phone"),
    email: text("email"),
    /** Zatrudniony / zwolniony – archiwizacja zamiast usuwania (historia zleceń, dokumentów). */
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("employees_tenant_id_idx").on(t.tenantId),
    // Cel kompozytowego FK z employee_documents (ten sam wzorzec co clients/client_sites).
    uniqueIndex("employees_tenant_id_id_unique").on(t.tenantId, t.id),
    check(
      "employees_employment_type_valid",
      sql`employment_type in (${sqlList(EMPLOYMENT_TYPES)})`,
    ),
    check("employees_rate_type_valid", sql`rate_type in (${sqlList(RATE_TYPES)})`),
    check("employees_full_name_length", sql`length(btrim(full_name)) between 1 and 200`),
    check("employees_rate_nonnegative", sql`rate_cents >= 0`),
    check(
      "employees_email_format",
      sql`email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+$'`,
    ),
  ],
);

/**
 * Dokument pracownika z terminem ważności (badania lekarskie, szkolenie BHP, zezwolenie na
 * pracę) – dashboard (krok późniejszy) ostrzega o zbliżającym się/minionym terminie.
 */
export const employeeDocuments = pgTable(
  "employee_documents",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull(),
    label: text("label").notNull(),
    expiresAt: date("expires_at", { mode: "string" }).notNull(),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("employee_documents_tenant_id_idx").on(t.tenantId),
    index("employee_documents_employee_id_idx").on(t.employeeId),
    // Złożony FK – pilnuje, że dokument wskazuje na pracownika Z TEJ SAMEJ firmy (wzorzec client_sites).
    foreignKey({
      columns: [t.employeeId, t.tenantId],
      foreignColumns: [employees.id, employees.tenantId],
    }).onDelete("cascade"),
    check("employee_documents_label_length", sql`length(btrim(label)) between 1 and 200`),
  ],
);

export const JOB_STATUSES = [
  "nowe",
  "zaplanowane",
  "w_drodze",
  "w_realizacji",
  "do_akceptacji",
  "zakonczone",
  "rozliczone",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface JobChecklistItem {
  label: string;
  done: boolean;
}

/**
 * Zlecenie (Etap 2, krok 5 – rdzeń modułu 3.5, bez zdjęć/podpisu/reklamacji, które wymagają
 * PWA z Fazy 3). `clientId` jest WYMAGANY i ma złożony FK z CASCADE (wzorzec client_sites) –
 * usunięcie klienta kasuje jego zlecenia, tak jak już kasuje jego obiekty.
 *
 * `siteId`/`employeeId`/`serviceId` są OPCJONALNE i CELOWO bez złożonego FK: PostgreSQL przy
 * `ON DELETE SET NULL` na złożonym kluczu zeruje WSZYSTKIE jego kolumny, czyli też `tenantId`
 * (NOT NULL) – błąd. Zamiast tego warstwa serwisu (`jobs.service.ts`) sprawdza istnienie i
 * przynależność do firmy przed zapisem (ten sam efekt, bez tej pułapki Postgresa).
 */
export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull(),
    siteId: uuid("site_id"),
    employeeId: uuid("employee_id"),
    serviceId: uuid("service_id"),
    status: text("status", { enum: JOB_STATUSES }).notNull().default("nowe"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    /**
     * Czas trwania w minutach – razem z `scheduledAt` tworzy przedział [start, start + czas),
     * z którego liczone będą kolizje ekip (Etap 2, krok 8). Opcjonalny: zlecenie bez czasu
     * trwania nie bierze udziału w wykrywaniu kolizji (jak `services.normMinutes`).
     */
    durationMinutes: integer("duration_minutes"),
    priceCents: integer("price_cents").notNull(),
    /** Skopiowana z usługi przy tworzeniu, potem edytowana niezależnie – odhaczana w aplikacji. */
    checklist: jsonb("checklist")
      .$type<JobChecklistItem[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("jobs_tenant_id_idx").on(t.tenantId),
    index("jobs_client_id_idx").on(t.clientId),
    index("jobs_employee_id_idx").on(t.employeeId),
    foreignKey({
      columns: [t.clientId, t.tenantId],
      foreignColumns: [clients.id, clients.tenantId],
    }).onDelete("cascade"),
    check("jobs_status_valid", sql`status in (${sqlList(JOB_STATUSES)})`),
    check("jobs_price_nonnegative", sql`price_cents >= 0`),
    check("jobs_duration_minutes_positive", sql`duration_minutes is null or duration_minutes > 0`),
  ],
);
