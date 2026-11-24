import { describe, expect, it } from "vitest";
import { fieldErrors } from "./auth.js";
import { INVOICE_LIMITS } from "./invoices.js";
import { invoiceDraftCreateSchema, invoiceDraftUpdateSchema } from "./invoice-draft.js";

const CLIENT = "0198f2c4-7a52-7c1e-9d3e-5b0a1c2d3e4f";
const line = {
  name: "Sprzątanie biura",
  quantityMilli: 1000,
  unitPriceCents: 100_000,
  vatRate: "23",
};

function createErrors(input: unknown): Record<string, string> {
  const r = invoiceDraftCreateSchema.safeParse(input);
  expect(r.success, "dane powinny zostać odrzucone").toBe(false);
  return r.error ? fieldErrors(r.error) : {};
}

function updateErrors(input: unknown): Record<string, string> {
  const r = invoiceDraftUpdateSchema.safeParse(input);
  expect(r.success, "dane powinny zostać odrzucone").toBe(false);
  return r.error ? fieldErrors(r.error) : {};
}

describe("invoiceDraftCreateSchema", () => {
  it("minimalny szkic: sam klient, reszta puste, pozycje domyślnie puste", () => {
    expect(invoiceDraftCreateSchema.parse({ clientId: CLIENT })).toEqual({
      clientId: CLIENT,
      buyerName: undefined,
      buyerNip: undefined,
      buyerAddressLine1: undefined,
      buyerAddressLine2: undefined,
      issueDate: undefined,
      saleDate: undefined,
      periodFrom: undefined,
      periodTo: undefined,
      paymentDueDate: undefined,
      paymentForm: undefined,
      bankAccount: undefined,
      exemptionBasis: undefined,
      notes: undefined,
      lines: [],
    });
  });

  it("pełny szkic: teksty przycięte, NIP i rachunek znormalizowane, pozycje zachowane", () => {
    const r = invoiceDraftCreateSchema.parse({
      clientId: CLIENT,
      buyerName: "  Biuro Przykładowe Sp. z o.o.  ",
      buyerNip: "PL 123-456-32-18",
      buyerAddressLine1: " ul. Przykładowa 5 ",
      buyerAddressLine2: "30-001 Kraków",
      issueDate: "2026-11-23",
      saleDate: "2026-11-20",
      periodFrom: "2026-11-01",
      periodTo: "2026-11-30",
      paymentDueDate: "2026-12-07",
      paymentForm: 6,
      bankAccount: "PL 61 1090 1014 0000 0712 1981 2874",
      exemptionBasis: " Art. 43 ust. 1 pkt 38 ",
      notes: " Dziękujemy ",
      lines: [{ ...line, unit: "usł." }],
    });
    expect(r).toMatchObject({
      buyerName: "Biuro Przykładowe Sp. z o.o.",
      buyerNip: "1234563218",
      buyerAddressLine1: "ul. Przykładowa 5",
      bankAccount: "61109010140000071219812874",
      exemptionBasis: "Art. 43 ust. 1 pkt 38",
      notes: "Dziękujemy",
      paymentForm: 6,
    });
    expect(r.lines).toEqual([{ ...line, unit: "usł." }]);
  });

  it("NIP: pominięty = undefined (serwer skopiuje z klienta), null i pusty = brak NIP-u (null)", () => {
    expect(invoiceDraftCreateSchema.parse({ clientId: CLIENT }).buyerNip).toBeUndefined();
    expect(
      invoiceDraftCreateSchema.parse({ clientId: CLIENT, buyerNip: null }).buyerNip,
    ).toBeNull();
    expect(
      invoiceDraftCreateSchema.parse({ clientId: CLIENT, buyerNip: "  " }).buyerNip,
    ).toBeNull();
  });

  it.each([
    [{ clientId: undefined }, { clientId: "client_id_invalid" }],
    [{ clientId: "nie-uuid" }, { clientId: "client_id_invalid" }],
    [{ buyerName: "x".repeat(513) }, { buyerName: "buyer_name_too_long" }],
    [{ buyerNip: "1234563219" }, { buyerNip: "nip_invalid" }],
    [{ buyerAddressLine1: "x".repeat(513) }, { buyerAddressLine1: "buyer_address_line1_too_long" }],
    [{ buyerAddressLine2: "x".repeat(513) }, { buyerAddressLine2: "buyer_address_line2_too_long" }],
    [{ issueDate: "2026-13-01" }, { issueDate: "date_invalid" }],
    [{ saleDate: "23.11.2026" }, { saleDate: "date_invalid" }],
    [{ paymentDueDate: "jutro" }, { paymentDueDate: "date_invalid" }],
    [{ paymentForm: 0 }, { paymentForm: "payment_form_invalid" }],
    [{ paymentForm: 8 }, { paymentForm: "payment_form_invalid" }],
    [{ paymentForm: 1.5 }, { paymentForm: "payment_form_invalid" }],
    [{ bankAccount: "abc" }, { bankAccount: "bank_account_invalid" }],
    [{ exemptionBasis: "x".repeat(501) }, { exemptionBasis: "exemption_basis_too_long" }],
    [{ notes: "x".repeat(2001) }, { notes: "notes_too_long" }],
  ])("odrzuca %j", (patch, expected) => {
    expect(createErrors({ clientId: CLIENT, ...patch })).toEqual(expected);
  });

  describe("okres, którego dotyczy faktura (OkresFa)", () => {
    it("tylko jedna z dat – odrzucone", () => {
      expect(createErrors({ clientId: CLIENT, periodFrom: "2026-11-01" })).toEqual({
        periodTo: "period_incomplete",
      });
      expect(createErrors({ clientId: CLIENT, periodTo: "2026-11-30" })).toEqual({
        periodTo: "period_incomplete",
      });
    });

    it("od > do – odrzucone; od = do przechodzi", () => {
      expect(
        createErrors({ clientId: CLIENT, periodFrom: "2026-11-30", periodTo: "2026-11-01" }),
      ).toEqual({ periodTo: "period_invalid" });
      expect(
        invoiceDraftCreateSchema.parse({
          clientId: CLIENT,
          periodFrom: "2026-11-05",
          periodTo: "2026-11-05",
        }),
      ).toMatchObject({ periodFrom: "2026-11-05", periodTo: "2026-11-05" });
    });
  });

  describe("pozycje", () => {
    it("błędy pozycji mają ścieżkę z numerem wiersza", () => {
      expect(
        createErrors({
          clientId: CLIENT,
          lines: [line, { ...line, vatRate: "7" }, { ...line, quantityMilli: 0, name: "" }],
        }),
      ).toEqual({
        "lines.1.vatRate": "vat_rate_invalid",
        "lines.2.name": "line_name_required",
        "lines.2.quantityMilli": "quantity_invalid",
      });
    });

    it(`maksymalnie ${String(INVOICE_LIMITS.maxLines)} pozycji`, () => {
      const many = Array.from({ length: INVOICE_LIMITS.maxLines + 1 }, () => line);
      expect(createErrors({ clientId: CLIENT, lines: many })).toEqual({ lines: "lines_too_many" });
      const atLimit = Array.from({ length: INVOICE_LIMITS.maxLines }, () => line);
      expect(
        invoiceDraftCreateSchema.parse({ clientId: CLIENT, lines: atLimit }).lines,
      ).toHaveLength(INVOICE_LIMITS.maxLines);
    });
  });
});

describe("invoiceDraftUpdateSchema (PUT: pełne zastąpienie treści szkicu)", () => {
  const ok = { buyerName: "Biuro Przykładowe Sp. z o.o.", lines: [line] };

  it("nazwa nabywcy jest wymagana; klienta nie da się zmienić (pole klienta jest ignorowane)", () => {
    expect(updateErrors({ lines: [line] })).toEqual({ buyerName: "buyer_name_required" });
    expect(updateErrors({ buyerName: "   " })).toEqual({ buyerName: "buyer_name_required" });
    const r = invoiceDraftUpdateSchema.parse({ ...ok, clientId: CLIENT });
    expect("clientId" in r).toBe(false);
  });

  it("pominięty NIP nabywcy oznacza jego usunięcie (null), nie kopiowanie z klienta", () => {
    expect(invoiceDraftUpdateSchema.parse(ok).buyerNip).toBeNull();
    expect(invoiceDraftUpdateSchema.parse({ ...ok, buyerNip: "123-456-32-18" }).buyerNip).toBe(
      "1234563218",
    );
  });

  it("te same reguły pól i okresu co przy tworzeniu", () => {
    expect(updateErrors({ ...ok, paymentForm: 9, bankAccount: "x" })).toEqual({
      paymentForm: "payment_form_invalid",
      bankAccount: "bank_account_invalid",
    });
    expect(updateErrors({ ...ok, periodFrom: "2026-11-30", periodTo: "2026-11-01" })).toEqual({
      periodTo: "period_invalid",
    });
  });

  it("pozycje: puste są dozwolone (szkic w trakcie wypełniania)", () => {
    expect(invoiceDraftUpdateSchema.parse({ buyerName: "X" }).lines).toEqual([]);
  });
});
