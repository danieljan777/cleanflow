import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextInvoiceCounter } from "../src/invoices.js";
import { withTenant } from "../src/tenant.js";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Etap 3, krok 11b – faktury: ograniczenia schematu, wystawianie (szkic → wystawiona), niezmienność
 * wystawionej faktury (triggery), izolacja firm i atomowy licznik numeracji.
 * Ograniczenia sprawdzamy jako admin (omija RLS), izolację i licznik jako rola `app` – tak jak API.
 */
const { CHECK_VIOLATION, UNIQUE_VIOLATION, FOREIGN_KEY_VIOLATION, RESTRICT_VIOLATION } = SQLSTATE;

let testDb: TestDatabase;
let admin: pg.Pool;
let appPool: pg.Pool;
let app: ReturnType<typeof drizzle>;

const ids = { A: "", B: "", clientA: "", clientB: "", seriesA: "", seriesB: "" };

type Row = Record<string, unknown>;

/** Błąd PostgreSQL z odrzuconej obietnicy; drizzle opakowuje błąd sterownika, właściwy jest w `cause`. */
async function pgErrorOf(promise: Promise<unknown>): Promise<pg.DatabaseError | undefined> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (err instanceof pg.DatabaseError) return err;
  const cause = (err as { cause?: unknown } | null)?.cause;
  return cause instanceof pg.DatabaseError ? cause : undefined;
}

/** INSERT z kolumn podanych jako obiekt; zwraca id nowego wiersza. */
async function insert(table: string, values: Row, pool: pg.Pool = admin): Promise<string> {
  const keys = Object.keys(values);
  const res = await pool.query<{ id: string }>(
    `insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${String(i + 1)}`).join(", ")}) returning id`,
    Object.values(values),
  );
  return res.rows[0]?.id ?? "";
}

const insertDraft = (extra: Row = {}) =>
  insert("invoices", {
    tenant_id: ids.A,
    client_id: ids.clientA,
    buyer_name: "Klient A",
    ...extra,
  });

const insertLine = (invoiceId: string, extra: Row = {}) =>
  insert("invoice_lines", {
    tenant_id: ids.A,
    invoice_id: invoiceId,
    position: 1,
    name: "Sprzątanie biura",
    quantity_milli: 1000,
    unit_price_cents: 100_000,
    vat_rate: "23",
    net_cents: 100_000,
    ...extra,
  });

const insertSummary = (invoiceId: string, rate: string, net: number, vat: number) =>
  admin.query(
    `insert into invoice_vat_summary (tenant_id, invoice_id, rate, net_cents, vat_cents) values ($1, $2, $3, $4, $5)`,
    [ids.A, invoiceId, rate, net, vat],
  );

/** Szkic z dwiema pozycjami (23% i 8%) i spójnymi sumami: netto 1500,00, VAT 270,00, brutto 1770,00 zł. */
async function insertCompleteDraft(extra: Row = {}): Promise<string> {
  const id = await insertDraft({
    total_net_cents: 150_000,
    total_vat_cents: 27_000,
    total_gross_cents: 177_000,
    ...extra,
  });
  await insertLine(id, { position: 1, vat_rate: "23", net_cents: 100_000 });
  await insertLine(id, {
    position: 2,
    name: "Mycie okien",
    vat_rate: "8",
    unit_price_cents: 50_000,
    net_cents: 50_000,
  });
  await insertSummary(id, "23", 100_000, 23_000);
  await insertSummary(id, "8", 50_000, 4_000);
  return id;
}

let numberSeq = 0;
/** UPDATE szkicu na wystawioną; `patch` nadpisuje domyślne wartości (np. żeby zepsuć dane). */
function issue(invoiceId: string, patch: Row = {}, pool: pg.Pool = admin): Promise<pg.QueryResult> {
  numberSeq += 1;
  const values: Row = {
    status: "issued",
    number: `FV/${String(numberSeq)}/11/2026`,
    series_id: ids.seriesA,
    issue_date: "2026-11-23",
    issued_at: new Date("2026-11-23T10:00:00Z"),
    seller_name: "Czysto i Sprawnie Sp. z o.o.",
    seller_nip: "1234563218",
    seller_address_l1: "ul. Testowa 1",
    seller_address_l2: "00-001 Warszawa",
    seller_vat_status: "active",
    ...patch,
  };
  const keys = Object.keys(values);
  return pool.query(
    `update invoices set ${keys.map((k, i) => `${k} = $${String(i + 2)}`).join(", ")} where id = $1`,
    [invoiceId, ...Object.values(values)],
  );
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  appPool = new pg.Pool({ ...testDb.app, max: 10 });
  app = drizzle(appPool);

  ids.A = await insert("tenants", { name: "Firma A" });
  ids.B = await insert("tenants", { name: "Firma B" });
  ids.clientA = await insert("clients", { tenant_id: ids.A, kind: "individual", name: "Klient A" });
  ids.clientB = await insert("clients", { tenant_id: ids.B, kind: "individual", name: "Klient B" });
  const pattern = "FV/{N}/{MM}/{RRRR}";
  ids.seriesA = await insert("invoice_series", {
    tenant_id: ids.A,
    name: "Domyślna",
    pattern,
    is_default: true,
  });
  ids.seriesB = await insert("invoice_series", {
    tenant_id: ids.B,
    name: "Domyślna",
    pattern,
    is_default: true,
  });
});

afterAll(async () => {
  await Promise.all([admin.end(), appPool.end()]);
  await testDb.drop();
});

describe("tenants: status VAT", () => {
  const setVat = (tenantId: string, status: string, basis: string | null) =>
    admin.query(`update tenants set vat_status = $2, vat_exemption_basis = $3 where id = $1`, [
      tenantId,
      status,
      basis,
    ]);

  it("domyślnie firma jest czynnym podatnikiem VAT, bez podstawy zwolnienia", async () => {
    const { rows } = await admin.query(
      `select vat_status, vat_exemption_basis from tenants where id = $1`,
      [ids.A],
    );
    expect(rows[0]).toEqual({ vat_status: "active", vat_exemption_basis: null });
  });

  it("zwolniona z podstawą prawną – przechodzi, powrót do czynnego z NULL – też", async () => {
    const t = await insert("tenants", { name: "Zwolniona" });
    await setVat(t, "exempt", "Art. 113 ust. 1 ustawy o VAT");
    await setVat(t, "active", null);
  });

  it.each([
    ["zwolniona bez podstawy (NULL)", "exempt", null],
    ["zwolniona z podstawą z samych spacji", "exempt", "   "],
    ["zwolniona z podstawą dłuższą niż 500 znaków", "exempt", "x".repeat(501)],
    ["czynna z podstawą zwolnienia", "active", "Art. 113"],
  ])("odrzuca: %s", async (_label, status, basis) => {
    await expectPgError(
      setVat(ids.A, status, basis),
      CHECK_VIOLATION,
      "tenants_vat_exemption_consistent",
    );
  });

  describe("adres i rachunek bankowy (krok 11c-1)", () => {
    const setProfile = (column: string, value: string | null) =>
      admin.query(`update tenants set ${column} = $2 where id = $1`, [ids.A, value]);

    it.each(["address_line1", "address_line2"])(
      "%s: 512 znaków przechodzi, 513 – nie",
      async (column) => {
        await setProfile(column, "x".repeat(512));
        await expectPgError(
          setProfile(column, "x".repeat(513)),
          CHECK_VIOLATION,
          "tenants_address_length",
        );
        await setProfile(column, null);
      },
    );

    it.each([
      "abc",
      "123456789",
      "1".repeat(35),
      "PL61109010140000071219812874",
      "61 1090 1014 0000",
    ])("rachunek %j – odrzucony (tylko 10–34 cyfr bez spacji i prefiksu)", async (value) => {
      await expectPgError(
        setProfile("bank_account", value),
        CHECK_VIOLATION,
        "tenants_bank_account_format",
      );
    });

    it("rachunek: 10 i 34 cyfry oraz NULL przechodzą", async () => {
      await setProfile("bank_account", "1".repeat(10));
      await setProfile("bank_account", "1".repeat(34));
      await setProfile("bank_account", null);
    });
  });

  it("odrzuca nieznany status", async () => {
    await expectPgError(setVat(ids.A, "inny", null), CHECK_VIOLATION, "tenants_vat_status_valid");
  });
});

describe("invoice_series", () => {
  const add = (extra: Row) =>
    insert("invoice_series", {
      tenant_id: ids.A,
      name: `S-${String(Math.random())}`,
      pattern: "FV/{N}",
      ...extra,
    });

  it.each([
    ["wzorzec bez {N}", { pattern: "FV/2026" }, "invoice_series_pattern_has_counter"],
    ["wzorzec z dwoma {N}", { pattern: "{N}/{N}" }, "invoice_series_pattern_has_counter"],
    ["wzorzec za krótki", { pattern: "{N" }, "invoice_series_pattern_has_counter"],
    [
      "wzorzec za długi",
      { pattern: `{N}${"x".repeat(100)}` },
      "invoice_series_pattern_has_counter",
    ],
    ["nieznany okres zerowania", { reset_period: "week" }, "invoice_series_reset_valid"],
    ["pusta nazwa", { name: "  " }, "invoice_series_name_length"],
  ])("odrzuca: %s", async (_label, extra, constraint) => {
    await expectPgError(add(extra), CHECK_VIOLATION, constraint);
  });

  it("nazwa jest unikalna w firmie, ale może się powtórzyć w innej", async () => {
    await add({ name: "Zaliczkowe" });
    await expectPgError(
      add({ name: "Zaliczkowe" }),
      UNIQUE_VIOLATION,
      "invoice_series_tenant_name_unique",
    );
    await insert("invoice_series", { tenant_id: ids.B, name: "Zaliczkowe", pattern: "ZAL/{N}" });
  });

  it("co najwyżej jedna seria domyślna na firmę (inne firmy i serie niedomyślne bez ograniczeń)", async () => {
    await expectPgError(
      add({ is_default: true }),
      UNIQUE_VIOLATION,
      "invoice_series_one_default_per_tenant",
    );
    await add({ is_default: false });
    await add({ is_default: false });
  });
});

describe("invoices: ograniczenia schematu", () => {
  it("poprawny szkic przechodzi i ma sensowne domyślne wartości", async () => {
    const id = await insertDraft();
    const { rows } = await admin.query(
      `select kind, status, number, total_net_cents, total_vat_cents, total_gross_cents from invoices where id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({
      kind: "VAT",
      status: "draft",
      number: null,
      total_net_cents: 0,
      total_vat_cents: 0,
      total_gross_cents: 0,
    });
  });

  it.each([
    ["rodzaj spoza listy", { kind: "KOR" }, "invoices_kind_valid"],
    ["szkic z numerem", { number: "FV/1/11/2026" }, "invoices_draft_has_no_number"],
    ["pusta nazwa nabywcy", { buyer_name: "  " }, "invoices_buyer_name_length"],
    ["NIP nabywcy z literą", { buyer_nip: "12345A7890" }, "invoices_buyer_nip_format"],
    ["NIP sprzedawcy za krótki", { seller_nip: "123" }, "invoices_seller_nip_format"],
    ["okres tylko od", { period_from: "2026-11-01" }, "invoices_period_consistent"],
    [
      "okres od > do",
      { period_from: "2026-11-30", period_to: "2026-11-01" },
      "invoices_period_consistent",
    ],
    ["forma płatności 0", { payment_form: 0 }, "invoices_payment_form_valid"],
    ["forma płatności 8", { payment_form: 8 }, "invoices_payment_form_valid"],
    ["rachunek z literami", { bank_account: "PL12ABCD" }, "invoices_bank_account_format"],
    [
      "status VAT sprzedawcy spoza listy",
      { seller_vat_status: "x" },
      "invoices_seller_vat_status_valid",
    ],
    ["pusta podstawa zwolnienia", { exemption_basis: "  " }, "invoices_exemption_basis_length"],
    [
      "brutto ≠ netto + VAT",
      { total_net_cents: 100, total_vat_cents: 23, total_gross_cents: 100 },
      "invoices_totals_consistent",
    ],
    [
      "ujemne netto faktury VAT",
      { total_net_cents: -1, total_vat_cents: 0, total_gross_cents: -1 },
      "invoices_vat_totals_nonnegative",
    ],
    ["za długie uwagi", { notes: "x".repeat(2001) }, "invoices_text_lengths"],
    ["za długi adres nabywcy", { buyer_address_l1: "x".repeat(513) }, "invoices_text_lengths"],
  ])("odrzuca: %s", async (_label, extra, constraint) => {
    await expectPgError(insertDraft(extra), CHECK_VIOLATION, constraint);
  });

  it("status spoza listy: przy INSERT zatrzymuje go trigger (tylko szkic), przy UPDATE – ograniczenie CHECK", async () => {
    await expectPgError(
      insertDraft({ status: "anulowana" }),
      CHECK_VIOLATION,
      "invoices_insert_as_draft",
    );
    const id = await insertDraft();
    await expectPgError(
      admin.query(`update invoices set status = 'anulowana' where id = $1`, [id]),
      CHECK_VIOLATION,
      "invoices_status_valid",
    );
  });

  it("faktura nie może powstać od razu jako wystawiona (tylko przez przejście ze szkicu)", async () => {
    await expectPgError(
      insertDraft({ status: "issued", number: "FV/9/11/2026" }),
      CHECK_VIOLATION,
      "invoices_insert_as_draft",
    );
  });

  it("klient i seria z innej firmy – odrzucone przez złożone klucze obce", async () => {
    await expectPgError(insertDraft({ client_id: ids.clientB }), FOREIGN_KEY_VIOLATION);
    await expectPgError(insertDraft({ series_id: ids.seriesB }), FOREIGN_KEY_VIOLATION);
  });

  it("klienta z fakturą nie da się usunąć, klienta bez faktury – tak", async () => {
    const withInvoice = await insert("clients", {
      tenant_id: ids.A,
      kind: "individual",
      name: "Z fakturą",
    });
    await insertDraft({ client_id: withInvoice });
    await expectPgError(
      admin.query(`delete from clients where id = $1`, [withInvoice]),
      FOREIGN_KEY_VIOLATION,
    );
    const without = await insert("clients", {
      tenant_id: ids.A,
      kind: "individual",
      name: "Bez faktury",
    });
    await admin.query(`delete from clients where id = $1`, [without]);
  });

  it("serii z fakturą nie da się usunąć, serii bez faktur – tak (liczniki znikają razem z nią)", async () => {
    const used = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Używana",
      pattern: "U/{N}",
    });
    await insertDraft({ series_id: used });
    await expectPgError(
      admin.query(`delete from invoice_series where id = $1`, [used]),
      FOREIGN_KEY_VIOLATION,
    );

    const unused = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Nieużywana",
      pattern: "N/{N}",
    });
    await admin.query(
      `insert into invoice_number_counters (tenant_id, series_id, period_key, last_number) values ($1, $2, '2026-11', 3)`,
      [ids.A, unused],
    );
    await admin.query(`delete from invoice_series where id = $1`, [unused]);
    const left = await admin.query(`select 1 from invoice_number_counters where series_id = $1`, [
      unused,
    ]);
    expect(left.rowCount).toBe(0);
  });

  describe("pozycje i podsumowanie VAT", () => {
    it.each([
      ["pozycja 0", { position: 0 }, "invoice_lines_position_positive"],
      ["pusta nazwa", { name: " " }, "invoice_lines_name_length"],
      ["pusta jednostka", { unit: " " }, "invoice_lines_unit_length"],
      ["ilość 0", { quantity_milli: 0 }, "invoice_lines_quantity_range"],
      ["ilość ponad limit", { quantity_milli: 100_000_001 }, "invoice_lines_quantity_range"],
      ["ujemna cena", { unit_price_cents: -1 }, "invoice_lines_unit_price_range"],
      ["nieznana stawka", { vat_rate: "7" }, "invoice_lines_vat_rate_valid"],
      ["ujemna wartość netto", { net_cents: -1 }, "invoice_lines_net_range"],
      ["wartość netto ponad limit", { net_cents: 1_000_000_001 }, "invoice_lines_net_range"],
    ])("pozycja odrzuca: %s", async (_label, extra, constraint) => {
      const inv = await insertDraft();
      await expectPgError(insertLine(inv, extra), CHECK_VIOLATION, constraint);
    });

    it("numer pozycji jest unikalny w obrębie faktury", async () => {
      const inv = await insertDraft();
      await insertLine(inv, { position: 1 });
      await expectPgError(
        insertLine(inv, { position: 1 }),
        UNIQUE_VIOLATION,
        "invoice_lines_invoice_position_unique",
      );
      await insertLine(inv, { position: 2 });
    });

    it("pozycja z inną firmą niż faktura – odrzucona (złożony FK)", async () => {
      const inv = await insertDraft();
      await expectPgError(insertLine(inv, { tenant_id: ids.B }), FOREIGN_KEY_VIOLATION);
    });

    it("podsumowanie: stawki zw i 0 KR nie mogą mieć VAT; nieznana stawka odrzucona", async () => {
      const inv = await insertDraft();
      await expectPgError(
        insertSummary(inv, "zw", 1000, 1),
        CHECK_VIOLATION,
        "invoice_vat_summary_zero_rate_no_vat",
      );
      await expectPgError(
        insertSummary(inv, "0 KR", 1000, 5),
        CHECK_VIOLATION,
        "invoice_vat_summary_zero_rate_no_vat",
      );
      await expectPgError(
        insertSummary(inv, "7", 1000, 70),
        CHECK_VIOLATION,
        "invoice_vat_summary_rate_valid",
      );
      await expectPgError(
        insertSummary(inv, "23", -1, 0),
        CHECK_VIOLATION,
        "invoice_vat_summary_amounts_range",
      );
      await insertSummary(inv, "zw", 1000, 0);
      await expectPgError(insertSummary(inv, "zw", 5, 0), UNIQUE_VIOLATION); // jedna stawka raz na fakturę
    });
  });
});

describe("wystawianie: szkic → wystawiona", () => {
  it("spójna faktura zostaje wystawiona", async () => {
    const id = await insertCompleteDraft();
    await issue(id);
    const { rows } = await admin.query<{ status: string }>(
      `select status from invoices where id = $1`,
      [id],
    );
    expect(rows[0]?.status).toBe("issued");
  });

  it("szkic można edytować do woli (także pozycje), a usunięcie szkicu kasuje pozycje i podsumowanie", async () => {
    const id = await insertCompleteDraft();
    await admin.query(`update invoices set notes = 'zmiana' where id = $1`, [id]);
    await admin.query(`update invoice_lines set name = 'Zmieniona' where invoice_id = $1`, [id]);
    await admin.query(`delete from invoice_lines where invoice_id = $1 and position = 2`, [id]);
    await admin.query(`delete from invoices where id = $1`, [id]);
    for (const table of ["invoice_lines", "invoice_vat_summary"]) {
      const left = await admin.query(`select 1 from ${table} where invoice_id = $1`, [id]);
      expect(left.rowCount, table).toBe(0);
    }
  });

  it("faktura bez pozycji nie może zostać wystawiona", async () => {
    const id = await insertDraft();
    await expectPgError(issue(id), CHECK_VIOLATION, "invoices_issue_needs_lines");
  });

  it("suma netto faktury różna od sumy pozycji – odrzucona", async () => {
    const id = await insertCompleteDraft({
      total_net_cents: 149_999,
      total_vat_cents: 27_000,
      total_gross_cents: 176_999,
    });
    await expectPgError(issue(id), CHECK_VIOLATION, "invoices_issue_totals_match_lines");
  });

  it("podsumowanie VAT niezgodne z pozycjami (inne netto / brakująca / nadmiarowa stawka) – odrzucone", async () => {
    const differentNet = await insertCompleteDraft();
    await admin.query(
      `update invoice_vat_summary set net_cents = 99999 where invoice_id = $1 and rate = '23'`,
      [differentNet],
    );
    await expectPgError(
      issue(differentNet),
      CHECK_VIOLATION,
      "invoices_issue_summary_matches_lines",
    );

    const missingRate = await insertCompleteDraft();
    await admin.query(`delete from invoice_vat_summary where invoice_id = $1 and rate = '8'`, [
      missingRate,
    ]);
    await expectPgError(
      issue(missingRate),
      CHECK_VIOLATION,
      "invoices_issue_summary_matches_lines",
    );

    const extraRate = await insertCompleteDraft();
    await insertSummary(extraRate, "5", 0, 0);
    await expectPgError(issue(extraRate), CHECK_VIOLATION, "invoices_issue_summary_matches_lines");
  });

  it("sumy faktury niezgodne z podsumowaniem VAT (VAT) – odrzucone", async () => {
    const id = await insertCompleteDraft({
      total_net_cents: 150_000,
      total_vat_cents: 26_999,
      total_gross_cents: 176_999,
    });
    await expectPgError(issue(id), CHECK_VIOLATION, "invoices_issue_summary_matches_totals");
  });

  it("sprzedawca zwolniony z VAT: tylko stawka zw; pozycja zw wymaga podstawy prawnej", async () => {
    const exemptWithVat = await insertCompleteDraft();
    await expectPgError(
      issue(exemptWithVat, { seller_vat_status: "exempt", exemption_basis: "Art. 113 ust. 1" }),
      CHECK_VIOLATION,
      "invoices_issue_exempt_only_zw",
    );

    const zwDraft = async () => {
      const id = await insertDraft({ total_net_cents: 10_000, total_gross_cents: 10_000 });
      await insertLine(id, { vat_rate: "zw", unit_price_cents: 10_000, net_cents: 10_000 });
      await insertSummary(id, "zw", 10_000, 0);
      return id;
    };
    await expectPgError(
      issue(await zwDraft(), { seller_vat_status: "exempt" }),
      CHECK_VIOLATION,
      "invoices_issue_zw_needs_basis",
    );
    await issue(await zwDraft(), {
      seller_vat_status: "exempt",
      exemption_basis: "Art. 113 ust. 1 ustawy o VAT",
    });
    // czynny podatnik też może mieć pozycję zw (np. art. 43), ale musi podać podstawę
    await expectPgError(issue(await zwDraft()), CHECK_VIOLATION, "invoices_issue_zw_needs_basis");
    await issue(await zwDraft(), { exemption_basis: "Art. 43 ust. 1 pkt 38 ustawy o VAT" });
  });

  it.each([
    ["numer", { number: null }],
    ["seria", { series_id: null }],
    ["data wystawienia", { issue_date: null }],
    ["czas wystawienia", { issued_at: null }],
    ["nazwa sprzedawcy", { seller_name: null }],
    ["NIP sprzedawcy", { seller_nip: null }],
    ["adres sprzedawcy", { seller_address_l1: null }],
    ["status VAT sprzedawcy", { seller_vat_status: null }],
  ])("brak pola „%s” blokuje wystawienie", async (_label, patch) => {
    const id = await insertCompleteDraft();
    await expectPgError(issue(id, patch), CHECK_VIOLATION, "invoices_issued_complete");
  });

  it("numer faktury jest unikalny w firmie (rodzaj + numer), a w innej firmie może się powtórzyć", async () => {
    const first = await insertCompleteDraft();
    const second = await insertCompleteDraft();
    await issue(first, { number: "FV/UNIKAT/1" });
    await expectPgError(
      issue(second, { number: "FV/UNIKAT/1" }),
      UNIQUE_VIOLATION,
      "invoices_tenant_kind_number_unique",
    );
    // firma B: ten sam numer jest dozwolony
    const draftB = await insert("invoices", {
      tenant_id: ids.B,
      client_id: ids.clientB,
      buyer_name: "B",
    });
    await insert("invoice_lines", {
      tenant_id: ids.B,
      invoice_id: draftB,
      position: 1,
      name: "x",
      quantity_milli: 1000,
      unit_price_cents: 100,
      vat_rate: "zw",
      net_cents: 100,
    });
    await admin.query(
      `insert into invoice_vat_summary (tenant_id, invoice_id, rate, net_cents, vat_cents) values ($1, $2, 'zw', 100, 0)`,
      [ids.B, draftB],
    );
    await admin.query(
      `update invoices set total_net_cents = 100, total_gross_cents = 100 where id = $1`,
      [draftB],
    );
    await issue(draftB, {
      number: "FV/UNIKAT/1",
      series_id: ids.seriesB,
      exemption_basis: "Art. 113",
    });
  });
});

describe("niezmienność wystawionej faktury", () => {
  let issued = "";
  beforeAll(async () => {
    issued = await insertCompleteDraft();
    await issue(issued);
  });

  it.each([
    ["zmiana uwag", `update invoices set notes = 'x' where id = $1`],
    [
      "zmiana kwoty",
      `update invoices set total_net_cents = 1, total_gross_cents = 1 + total_vat_cents where id = $1`,
    ],
    ["powrót do szkicu", `update invoices set status = 'draft', number = null where id = $1`],
    ["usunięcie", `delete from invoices where id = $1`],
  ])("faktura: %s – zabronione", async (_label, query) => {
    await expectPgError(
      admin.query(query, [issued]),
      RESTRICT_VIOLATION,
      "invoices_issued_immutable",
    );
  });

  it.each([
    ["pozycja: zmiana", `update invoice_lines set name = 'x' where invoice_id = $1`],
    ["pozycja: usunięcie", `delete from invoice_lines where invoice_id = $1`],
    [
      "podsumowanie: zmiana",
      `update invoice_vat_summary set vat_cents = 0 where invoice_id = $1 and rate = '23'`,
    ],
    ["podsumowanie: usunięcie", `delete from invoice_vat_summary where invoice_id = $1`],
  ])("%s – zabronione", async (_label, query) => {
    await expectPgError(
      admin.query(query, [issued]),
      RESTRICT_VIOLATION,
      "invoices_issued_immutable",
    );
  });

  it("nie da się dodać pozycji ani podsumowania do wystawionej faktury", async () => {
    await expectPgError(
      insertLine(issued, { position: 3 }),
      RESTRICT_VIOLATION,
      "invoices_issued_immutable",
    );
    await expectPgError(
      insertSummary(issued, "5", 0, 0),
      RESTRICT_VIOLATION,
      "invoices_issued_immutable",
    );
  });

  it("nie da się przenieść pozycji do wystawionej faktury ani z niej", async () => {
    const draft = await insertDraft();
    const lineId = await insertLine(draft, { position: 1 });
    await expectPgError(
      admin.query(`update invoice_lines set invoice_id = $2 where id = $1`, [lineId, issued]),
      RESTRICT_VIOLATION,
      "invoices_issued_immutable",
    );
    const issuedLine = (
      await admin.query<{ id: string }>(
        `select id from invoice_lines where invoice_id = $1 limit 1`,
        [issued],
      )
    ).rows[0]?.id;
    await expectPgError(
      admin.query(`update invoice_lines set invoice_id = $2 where id = $1`, [issuedLine, draft]),
      RESTRICT_VIOLATION,
      "invoices_issued_immutable",
    );
  });

  it("rola aplikacji (jak API) nie obchodzi ochrony", async () => {
    const err = await pgErrorOf(
      withTenant(app, ids.A, (tx) =>
        tx.execute(sql`update invoices set notes = 'obejście' where id = ${issued}`),
      ),
    );
    expect(err?.code).toBe(RESTRICT_VIOLATION);
    expect(err?.constraint).toBe("invoices_issued_immutable");
    const { rows } = await admin.query<{ notes: string | null }>(
      `select notes from invoices where id = $1`,
      [issued],
    );
    expect(rows[0]?.notes).toBeNull();
  });

  it("firmy z wystawionymi fakturami nie da się usunąć (dokument księgowy), firmę ze szkicami – tak", async () => {
    await expectPgError(
      admin.query(`delete from tenants where id = $1`, [ids.A]),
      RESTRICT_VIOLATION,
    );

    const t = await insert("tenants", { name: "Tylko szkice" });
    const c = await insert("clients", { tenant_id: t, kind: "individual", name: "C" });
    await insert("invoices", { tenant_id: t, client_id: c, buyer_name: "C" });
    await admin.query(`delete from tenants where id = $1`, [t]);
  });
});

describe("izolacja firm (RLS)", () => {
  it("firma B nie widzi serii, faktur, pozycji, podsumowań ani liczników firmy A", async () => {
    const inv = await insertCompleteDraft();
    await admin.query(
      `insert into invoice_number_counters (tenant_id, series_id, period_key, last_number) values ($1, $2, '1999-01', 1)`,
      [ids.A, ids.seriesA],
    );
    for (const table of [
      "invoice_series",
      "invoice_number_counters",
      "invoices",
      "invoice_lines",
      "invoice_vat_summary",
    ]) {
      const asB = await withTenant(
        app,
        ids.B,
        async (tx) => (await tx.execute(sql.raw(`select * from ${table}`))).rows,
      );
      expect(
        asB.every((r) => r.tenant_id === ids.B),
        `${table}: firma B widzi cudze wiersze`,
      ).toBe(true);
      const asA = await withTenant(
        app,
        ids.A,
        async (tx) => (await tx.execute(sql.raw(`select * from ${table}`))).rows,
      );
      expect(asA.length, `${table}: firma A powinna widzieć swoje wiersze`).toBeGreaterThan(0);
    }
    const peek = await withTenant(
      app,
      ids.B,
      async (tx) => (await tx.execute(sql`select id from invoices where id = ${inv}`)).rows,
    );
    expect(peek).toHaveLength(0);
  });

  it("firma B nie wstawi faktury ani serii z identyfikatorem firmy A", async () => {
    const inv = await pgErrorOf(
      withTenant(app, ids.B, (tx) =>
        tx.execute(
          sql`insert into invoices (tenant_id, client_id, buyer_name) values (${ids.A}, ${ids.clientA}, 'x')`,
        ),
      ),
    );
    expect(inv?.code).toBe(SQLSTATE.INSUFFICIENT_PRIVILEGE);
    const ser = await pgErrorOf(
      withTenant(app, ids.B, (tx) =>
        tx.execute(
          sql`insert into invoice_series (tenant_id, name, pattern) values (${ids.A}, 'x', 'X/{N}')`,
        ),
      ),
    );
    expect(ser?.code).toBe(SQLSTATE.INSUFFICIENT_PRIVILEGE);
  });

  it("firma B nie zmieni ani nie usunie szkicu firmy A (0 wierszy, bez błędu)", async () => {
    const inv = await insertCompleteDraft();
    const res = await withTenant(app, ids.B, (tx) =>
      tx.execute(sql`update invoices set notes = 'x' where id = ${inv}`),
    );
    expect(res.rowCount).toBe(0);
    const del = await withTenant(app, ids.B, (tx) =>
      tx.execute(sql`delete from invoices where id = ${inv}`),
    );
    expect(del.rowCount).toBe(0);
  });
});

describe("nextInvoiceCounter", () => {
  const next = (period: string, seriesId = ids.seriesA, tenantId = ids.A) =>
    withTenant(app, tenantId, (tx) => nextInvoiceCounter(tx, tenantId, seriesId, period));

  it("numeruje kolejno od 1, osobno dla każdego okresu; faktura z datą wstecz nie cofa bieżącego okresu", async () => {
    const series = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Liczniki-1",
      pattern: "L/{N}",
    });
    expect(await next("2026-11", series)).toBe(1);
    expect(await next("2026-11", series)).toBe(2);
    expect(await next("2026-12", series)).toBe(1);
    expect(await next("2026-11", series)).toBe(3); // wystawienie z datą z listopada po grudniu
    expect(await next("", series)).toBe(1); // seria bez zerowania ma osobny, pusty klucz
    expect(await next("", series)).toBe(2);
  });

  it("serie są niezależne", async () => {
    const s1 = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Liczniki-2a",
      pattern: "A/{N}",
    });
    const s2 = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Liczniki-2b",
      pattern: "B/{N}",
    });
    expect(await next("2026", s1)).toBe(1);
    expect(await next("2026", s1)).toBe(2);
    expect(await next("2026", s2)).toBe(1);
  });

  it("10 równoległych wystawień dostaje 10 różnych, kolejnych numerów (bez duplikatów i dziur)", async () => {
    const series = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Liczniki-3",
      pattern: "P/{N}",
    });
    const results = await Promise.all(Array.from({ length: 10 }, () => next("2026-11", series)));
    expect([...results].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("wycofana transakcja zwalnia numer (brak dziur w numeracji)", async () => {
    const series = await insert("invoice_series", {
      tenant_id: ids.A,
      name: "Liczniki-4",
      pattern: "R/{N}",
    });
    expect(await next("2026-11", series)).toBe(1);
    await withTenant(app, ids.A, async (tx) => {
      expect(await nextInvoiceCounter(tx, ids.A, series, "2026-11")).toBe(2);
      throw new Error("wycofanie");
    }).catch(() => undefined);
    expect(await next("2026-11", series)).toBe(2);
  });

  it("seria innej firmy – odrzucona (złożony FK), niepoprawny klucz okresu – odrzucony", async () => {
    expect((await pgErrorOf(next("2026-11", ids.seriesB, ids.A)))?.code).toBe(
      FOREIGN_KEY_VIOLATION,
    );
    expect((await pgErrorOf(next("listopad")))?.code).toBe(CHECK_VIOLATION);
  });
});
