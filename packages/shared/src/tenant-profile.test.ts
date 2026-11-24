import { describe, expect, it } from "vitest";
import { fieldErrors } from "./auth.js";
import { tenantProfileSchema } from "./tenant-profile.js";

const ok = { name: "Czysto i Sprawnie Sp. z o.o.", vatStatus: "active" };

/** Kody błędów pól (pole → kod) dla niepoprawnych danych. */
function errorsOf(input: unknown): Record<string, string> {
  const r = tenantProfileSchema.safeParse(input);
  expect(r.success, "dane powinny zostać odrzucone").toBe(false);
  return r.error ? fieldErrors(r.error) : {};
}

describe("tenantProfileSchema", () => {
  it("minimalny profil (nazwa i status VAT): reszta pusta", () => {
    expect(tenantProfileSchema.parse(ok)).toEqual({
      name: "Czysto i Sprawnie Sp. z o.o.",
      vatStatus: "active",
      nip: undefined,
      addressLine1: undefined,
      addressLine2: undefined,
      bankAccount: undefined,
      vatExemptionBasis: undefined,
    });
  });

  it("pełny profil firmy zwolnionej z VAT: teksty przycięte, NIP i rachunek znormalizowane", () => {
    const r = tenantProfileSchema.parse({
      name: "  Jan Kowalski – sprzątanie  ",
      nip: "PL 123-456-32-18",
      addressLine1: "  ul. Testowa 1/2 ",
      addressLine2: "00-001 Warszawa",
      bankAccount: "PL 61 1090 1014 0000 0712 1981 2874",
      vatStatus: "exempt",
      vatExemptionBasis: " Art. 113 ust. 1 ustawy o VAT ",
    });
    expect(r).toEqual({
      name: "Jan Kowalski – sprzątanie",
      nip: "1234563218",
      addressLine1: "ul. Testowa 1/2",
      addressLine2: "00-001 Warszawa",
      bankAccount: "61109010140000071219812874",
      vatStatus: "exempt",
      vatExemptionBasis: "Art. 113 ust. 1 ustawy o VAT",
    });
  });

  it("puste teksty z formularza ('' i same spacje) oznaczają brak wartości", () => {
    const r = tenantProfileSchema.parse({
      ...ok,
      nip: "",
      addressLine1: "  ",
      addressLine2: "",
      bankAccount: "",
      vatExemptionBasis: "",
    });
    expect(r.nip).toBeUndefined();
    expect(r.addressLine1).toBeUndefined();
    expect(r.addressLine2).toBeUndefined();
    expect(r.bankAccount).toBeUndefined();
    expect(r.vatExemptionBasis).toBeUndefined();
  });

  it("null (z API) też oznacza brak wartości", () => {
    const r = tenantProfileSchema.parse({
      ...ok,
      addressLine1: null,
      bankAccount: null,
      nip: null,
    });
    expect(r.addressLine1).toBeUndefined();
    expect(r.bankAccount).toBeUndefined();
    expect(r.nip).toBeUndefined();
  });

  it.each([
    [{ name: "" }, { name: "company_name_required" }],
    [{ name: "   " }, { name: "company_name_required" }],
    [{ name: "x".repeat(201) }, { name: "company_name_too_long" }],
    [{ nip: "1234563219" }, { nip: "nip_invalid" }],
    [{ nip: "abc" }, { nip: "nip_invalid" }],
    [{ addressLine1: "x".repeat(513) }, { addressLine1: "address_line1_too_long" }],
    [{ addressLine2: "x".repeat(513) }, { addressLine2: "address_line2_too_long" }],
    [{ bankAccount: "abc" }, { bankAccount: "bank_account_invalid" }],
    [{ bankAccount: "123456789" }, { bankAccount: "bank_account_invalid" }], // 9 cyfr
    [{ bankAccount: "1".repeat(35) }, { bankAccount: "bank_account_invalid" }], // 35 cyfr
    [{ vatStatus: "inny" }, { vatStatus: "vat_status_invalid" }],
    [{ vatStatus: undefined }, { vatStatus: "vat_status_invalid" }],
  ])("odrzuca %j", (patch, expected) => {
    expect(errorsOf({ ...ok, ...patch })).toEqual(expected);
  });

  it("brak nazwy w ogóle (pole nieobecne) – też company_name_required", () => {
    expect(errorsOf({ vatStatus: "active" })).toEqual({ name: "company_name_required" });
  });

  describe("podstawa zwolnienia z VAT", () => {
    it("zwolniony bez podstawy (brak, pusta, same spacje) – odrzucone", () => {
      for (const basis of [undefined, null, "", "   "]) {
        expect(errorsOf({ ...ok, vatStatus: "exempt", vatExemptionBasis: basis })).toEqual({
          vatExemptionBasis: "vat_exemption_basis_required",
        });
      }
    });

    it("czynny podatnik z podstawą zwolnienia – odrzucone", () => {
      expect(errorsOf({ ...ok, vatStatus: "active", vatExemptionBasis: "Art. 113" })).toEqual({
        vatExemptionBasis: "vat_exemption_basis_not_allowed",
      });
    });

    it("podstawa dłuższa niż 500 znaków – odrzucona", () => {
      expect(errorsOf({ ...ok, vatStatus: "exempt", vatExemptionBasis: "x".repeat(501) })).toEqual({
        vatExemptionBasis: "vat_exemption_basis_too_long",
      });
    });

    it("dokładnie 500 znaków przechodzi", () => {
      const r = tenantProfileSchema.parse({
        ...ok,
        vatStatus: "exempt",
        vatExemptionBasis: "x".repeat(500),
      });
      expect(r.vatExemptionBasis).toHaveLength(500);
    });
  });
});
