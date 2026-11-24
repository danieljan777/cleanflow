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
  smallint,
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

/** Status VAT sprzedawcy: `exempt` = zwolnienie podmiotowe (art. 113 ustawy o VAT). */
export const SELLER_VAT_STATUSES = ["active", "exempt"] as const;
export type SellerVatStatus = (typeof SELLER_VAT_STATUSES)[number];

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
    /** Status VAT firmy (Etap 3, krok 11b): `exempt` = zwolnienie podmiotowe, faktury ze stawką `zw`. */
    vatStatus: text("vat_status", { enum: SELLER_VAT_STATUSES }).notNull().default("active"),
    /** Podstawa prawna zwolnienia (pole `P_19A` FA(3)); wymagana dla `exempt`, zabroniona dla `active`. */
    vatExemptionBasis: text("vat_exemption_basis"),
    /** Adres siedziby jak w FA(3): `AdresL1` (ulica i numer) i `AdresL2` (kod pocztowy i miejscowość). */
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    /** Rachunek bankowy do faktur (`NrRB`): 10–34 cyfry, bez spacji i prefiksu kraju. */
    bankAccount: text("bank_account"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check(
      "tenants_address_length",
      sql`length(address_line1) <= 512 and length(address_line2) <= 512`,
    ),
    check(
      "tenants_bank_account_format",
      sql`bank_account is null or bank_account ~ '^[0-9]{10,34}$'`,
    ),
    check("tenants_name_length", sql`length(btrim(name)) between 1 and 200`),
    check("tenants_nip_format", sql`nip ~ '^[0-9]{10}$'`),
    check("tenants_plan_valid", sql`plan in (${sqlList(PLANS)})`),
    check("tenants_vat_status_valid", sql`vat_status in (${sqlList(SELLER_VAT_STATUSES)})`),
    check(
      "tenants_vat_exemption_consistent",
      // coalesce: dla NULL `length(btrim(NULL))` daje NULL, a CHECK przepuszcza NULL – bez niego
      // `exempt` bez podstawy prawnej przeszedłby niezauważony.
      sql`(vat_status = 'exempt' and coalesce(length(btrim(vat_exemption_basis)), 0) between 1 and 500)
        or (vat_status <> 'exempt' and vat_exemption_basis is null)`,
    ),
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

/* ------------------------------------------------------------------------------------------------
 * Faktury (Etap 3, krok 11b). Projekt i uzasadnienie: docs/faktury-projekt.md.
 *
 * - Kwoty w groszach, ilości w tysięcznych jednostki (liczby całkowite, bez błędów zmiennoprzecinkowych).
 * - Faktura jest szkicem (`draft`) albo wystawioną (`issued`). WYSTAWIONA JEST NIEZMIENNA – pilnują tego
 *   triggery z migracji 0019 (w bazie, nie tylko w aplikacji). Poprawia się ją fakturą korygującą (krok 11c-2).
 * - Dane sprzedawcy i nabywcy to MIGAWKA z chwili wystawienia, bo dane klienta i firmy się zmieniają.
 * - Reguły liczenia VAT (zaokrąglenia) są w `packages/shared/src/invoices.ts`, nie w bazie; baza pilnuje
 *   spójności sum (brutto = netto + VAT, sumy pozycji = sumy faktury) przy wystawieniu.
 * - Kolumn KSeF (numer, status wysyłki, UPO) tu nie ma – dojdą w kroku 11e, gdy będą potrzebne.
 * ---------------------------------------------------------------------------------------------- */

export const INVOICE_KINDS = ["VAT"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export const INVOICE_STATUSES = ["draft", "issued"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** Stawki jak w polu `P_12` FA(3): `0 KR` = 0% w kraju, `zw` = zwolnione od podatku. */
export const INVOICE_VAT_RATES = ["23", "8", "5", "0 KR", "zw"] as const;
export type InvoiceVatRate = (typeof INVOICE_VAT_RATES)[number];

/** Kiedy numeracja zaczyna się od 1: co miesiąc, co rok albo nigdy. */
export const INVOICE_RESET_PERIODS = ["month", "year", "none"] as const;
export type InvoiceResetPeriod = (typeof INVOICE_RESET_PERIODS)[number];

/**
 * Seria numeracji faktur. `pattern` zawiera znaczniki `{N}` (numer kolejny, dokładnie raz), `{MM}`, `{RRRR}`
 * (pełna walidacja w `isValidInvoicePattern` w shared; tu tylko minimalny strażnik). Numery z różnych serii
 * nie mogą się zdublować, bo unikalność dotyczy (firma, rodzaj, numer) – tak samo jak w KSeF.
 */
export const invoiceSeries = pgTable(
  "invoice_series",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    pattern: text("pattern").notNull(),
    resetPeriod: text("reset_period", { enum: INVOICE_RESET_PERIODS }).notNull().default("month"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("invoice_series_tenant_id_idx").on(t.tenantId),
    // Cel kompozytowych FK z liczników i faktur (wzorzec clients_tenant_id_id_unique).
    uniqueIndex("invoice_series_tenant_id_id_unique").on(t.tenantId, t.id),
    uniqueIndex("invoice_series_tenant_name_unique").on(t.tenantId, t.name),
    // Co najwyżej jedna seria domyślna na firmę.
    uniqueIndex("invoice_series_one_default_per_tenant")
      .on(t.tenantId)
      .where(sql`is_default`),
    check("invoice_series_name_length", sql`length(btrim(name)) between 1 and 100`),
    check(
      "invoice_series_pattern_has_counter",
      // `{N}` dokładnie raz: długość wzorca minus długość po usunięciu `{N}` = 3 znaki.
      sql`length(pattern) between 3 and 100
        and length(pattern) - length(replace(pattern, '{N}', '')) = 3`,
    ),
    check("invoice_series_reset_valid", sql`reset_period in (${sqlList(INVOICE_RESET_PERIODS)})`),
  ],
);

/**
 * Liczniki numeracji: jeden wiersz na (seria, okres). Numer nadaje atomowy `INSERT … ON CONFLICT DO UPDATE`
 * (blokada wiersza), więc równoległe wystawienia nie dostają tego samego numeru, a wystawienie faktury
 * z datą z poprzedniego miesiąca nie cofa licznika bieżącego okresu. `period_key`: `RRRR-MM`, `RRRR` lub pusty.
 */
export const invoiceNumberCounters = pgTable(
  "invoice_number_counters",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    seriesId: uuid("series_id").notNull(),
    periodKey: text("period_key").notNull(),
    lastNumber: integer("last_number").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.seriesId, t.periodKey] }),
    foreignKey({
      columns: [t.seriesId, t.tenantId],
      foreignColumns: [invoiceSeries.id, invoiceSeries.tenantId],
    }).onDelete("cascade"),
    check(
      "invoice_number_counters_period_key_format",
      sql`period_key ~ '^([0-9]{4}(-[0-9]{2})?)?$'`,
    ),
    check("invoice_number_counters_last_number_positive", sql`last_number >= 1`),
  ],
);

/**
 * Faktura. Klient i seria mają złożone FK BEZ kaskady (NO ACTION): nie da się usunąć klienta ani serii, do
 * których istnieje faktura (dokument księgowy trzeba przechowywać; API w kroku 11c pokaże czytelny błąd).
 * Szkic ma numer NULL; numer, data wystawienia, migawka sprzedawcy i `issued_at` są wymagane dla `issued`.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: INVOICE_KINDS }).notNull().default("VAT"),
    status: text("status", { enum: INVOICE_STATUSES }).notNull().default("draft"),
    seriesId: uuid("series_id"),
    /** Numer faktury (`P_2` FA(3)); NULL dla szkicu. Unikalny w obrębie (firma, rodzaj). */
    number: text("number"),
    clientId: uuid("client_id").notNull(),
    /** Data wystawienia (`P_1`). */
    issueDate: date("issue_date", { mode: "string" }),
    /** Data dostawy towaru / wykonania usługi (`P_6`), gdy różna od daty wystawienia. */
    saleDate: date("sale_date", { mode: "string" }),
    /** Okres, którego dotyczy faktura (`OkresFa`) – usługi cykliczne, np. sprzątanie w danym miesiącu. */
    periodFrom: date("period_from", { mode: "string" }),
    periodTo: date("period_to", { mode: "string" }),
    buyerName: text("buyer_name").notNull(),
    buyerNip: text("buyer_nip"),
    buyerAddressL1: text("buyer_address_l1"),
    buyerAddressL2: text("buyer_address_l2"),
    sellerName: text("seller_name"),
    sellerNip: text("seller_nip"),
    sellerAddressL1: text("seller_address_l1"),
    sellerAddressL2: text("seller_address_l2"),
    sellerVatStatus: text("seller_vat_status", { enum: SELLER_VAT_STATUSES }),
    /** Podstawa zwolnienia (`P_19A`); wymagana, gdy któraś pozycja ma stawkę `zw`. */
    exemptionBasis: text("exemption_basis"),
    paymentDueDate: date("payment_due_date", { mode: "string" }),
    /** Forma płatności jak w FA(3): 1 gotówka … 6 przelew, 7 mobilna. */
    paymentForm: smallint("payment_form"),
    bankAccount: text("bank_account"),
    notes: text("notes"),
    totalNetCents: integer("total_net_cents").notNull().default(0),
    totalVatCents: integer("total_vat_cents").notNull().default(0),
    /** Należność ogółem (`P_15`). */
    totalGrossCents: integer("total_gross_cents").notNull().default(0),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("invoices_tenant_id_idx").on(t.tenantId),
    index("invoices_client_id_idx").on(t.clientId),
    index("invoices_tenant_issue_date_idx").on(t.tenantId, t.issueDate),
    // Cel kompozytowych FK z pozycji i podsumowania VAT.
    uniqueIndex("invoices_tenant_id_id_unique").on(t.tenantId, t.id),
    // Odpowiednik reguły KSeF (NIP sprzedawcy + rodzaj + numer); firma ma jeden NIP. NULL-e się nie kolidują.
    uniqueIndex("invoices_tenant_kind_number_unique").on(t.tenantId, t.kind, t.number),
    foreignKey({
      columns: [t.clientId, t.tenantId],
      foreignColumns: [clients.id, clients.tenantId],
    }),
    foreignKey({
      columns: [t.seriesId, t.tenantId],
      foreignColumns: [invoiceSeries.id, invoiceSeries.tenantId],
    }),
    check("invoices_kind_valid", sql`kind in (${sqlList(INVOICE_KINDS)})`),
    check("invoices_status_valid", sql`status in (${sqlList(INVOICE_STATUSES)})`),
    check("invoices_number_length", sql`number is null or length(btrim(number)) between 1 and 256`),
    check("invoices_draft_has_no_number", sql`status = 'issued' or number is null`),
    check("invoices_buyer_name_length", sql`length(btrim(buyer_name)) between 1 and 512`),
    check("invoices_buyer_nip_format", sql`buyer_nip is null or buyer_nip ~ '^[0-9]{10}$'`),
    check("invoices_seller_nip_format", sql`seller_nip is null or seller_nip ~ '^[0-9]{10}$'`),
    check(
      "invoices_text_lengths",
      sql`length(buyer_address_l1) <= 512 and length(buyer_address_l2) <= 512
        and length(seller_name) <= 512 and length(seller_address_l1) <= 512
        and length(seller_address_l2) <= 512 and length(notes) <= 2000`,
    ),
    check(
      "invoices_period_consistent",
      sql`(period_from is null) = (period_to is null) and (period_from is null or period_from <= period_to)`,
    ),
    check("invoices_payment_form_valid", sql`payment_form is null or payment_form between 1 and 7`),
    check(
      "invoices_bank_account_format",
      sql`bank_account is null or bank_account ~ '^[0-9]{10,34}$'`,
    ),
    check(
      "invoices_seller_vat_status_valid",
      sql`seller_vat_status is null or seller_vat_status in (${sqlList(SELLER_VAT_STATUSES)})`,
    ),
    check(
      "invoices_exemption_basis_length",
      sql`exemption_basis is null or length(btrim(exemption_basis)) between 1 and 500`,
    ),
    check("invoices_totals_consistent", sql`total_gross_cents = total_net_cents + total_vat_cents`),
    check(
      "invoices_vat_totals_nonnegative",
      sql`kind <> 'VAT' or (total_net_cents >= 0 and total_vat_cents >= 0)`,
    ),
    check(
      "invoices_issued_complete",
      sql`status <> 'issued' or (
        number is not null and series_id is not null and issue_date is not null and issued_at is not null
        and seller_name is not null and seller_nip is not null and seller_address_l1 is not null
        and seller_vat_status is not null)`,
    ),
  ],
);

/** Pozycja faktury. Wartość netto jest zapisana (nie przeliczana po wystawieniu) – patrz `calculateInvoice`. */
export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull(),
    /** Numer wiersza (`NrWierszaFa`), od 1. */
    position: integer("position").notNull(),
    name: text("name").notNull(),
    unit: text("unit"),
    /** Ilość w tysięcznych jednostki: 2,5 godz. = 2500. */
    quantityMilli: integer("quantity_milli").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    vatRate: text("vat_rate", { enum: INVOICE_VAT_RATES }).notNull(),
    netCents: integer("net_cents").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("invoice_lines_invoice_id_idx").on(t.invoiceId),
    uniqueIndex("invoice_lines_invoice_position_unique").on(t.invoiceId, t.position),
    foreignKey({
      columns: [t.invoiceId, t.tenantId],
      foreignColumns: [invoices.id, invoices.tenantId],
    }).onDelete("cascade"),
    check("invoice_lines_position_positive", sql`position >= 1`),
    check("invoice_lines_name_length", sql`length(btrim(name)) between 1 and 512`),
    check("invoice_lines_unit_length", sql`unit is null or length(btrim(unit)) between 1 and 50`),
    check("invoice_lines_quantity_range", sql`quantity_milli between 1 and 100000000`),
    check("invoice_lines_unit_price_range", sql`unit_price_cents between 0 and 100000000`),
    check("invoice_lines_vat_rate_valid", sql`vat_rate in (${sqlList(INVOICE_VAT_RATES)})`),
    check("invoice_lines_net_range", sql`net_cents between 0 and 1000000000`),
  ],
);

/**
 * Podsumowanie VAT faktury per stawka (pola `P_13_x`/`P_14_x`). Zapisane, a nie wyliczane na bieżąco, bo reguła
 * zaokrągleń może się kiedyś zmienić, a wystawiona faktura musi zachować swoje kwoty.
 */
export const invoiceVatSummary = pgTable(
  "invoice_vat_summary",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull(),
    rate: text("rate", { enum: INVOICE_VAT_RATES }).notNull(),
    netCents: integer("net_cents").notNull(),
    vatCents: integer("vat_cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.invoiceId, t.rate] }),
    foreignKey({
      columns: [t.invoiceId, t.tenantId],
      foreignColumns: [invoices.id, invoices.tenantId],
    }).onDelete("cascade"),
    check("invoice_vat_summary_rate_valid", sql`rate in (${sqlList(INVOICE_VAT_RATES)})`),
    check(
      "invoice_vat_summary_amounts_range",
      sql`net_cents between 0 and 2000000000 and vat_cents >= 0`,
    ),
    check("invoice_vat_summary_zero_rate_no_vat", sql`rate not in ('0 KR', 'zw') or vat_cents = 0`),
  ],
);
