import { z } from "zod";
import { SELLER_VAT_STATUSES } from "./invoices.js";
import { isValidNip, normalizeNip } from "./nip.js";

/**
 * Profil firmy (Etap 3, krok 11c-1): dane sprzedawcy potrzebne do wystawiania faktur. Wspólny schemat
 * dla API i formularzy. Pusty tekst, same spacje i `null` oznaczają „brak wartości” (pole jest czyszczone).
 *
 * NIP jest znormalizowany (10 cyfr). Czy wolno go zmienić, rozstrzyga serwer (NIP ustawia się tylko,
 * gdy firma go nie ma; patrz `TenantProfileService`).
 */

/** Tekst opcjonalny: przycięty, pusty → `undefined`; błąd `<prefix>_too_long` po przekroczeniu limitu. */
const optionalText = (prefix: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `${prefix}_too_long` })
    .nullish()
    .transform((v) => (v === undefined || v === null || v === "" ? undefined : v));

const requiredText = (prefix: string, max: number) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(max, { error: `${prefix}_too_long` });

const nip = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? normalizeNip(v) : undefined))
  .refine((v) => v === undefined || isValidNip(v), { error: "nip_invalid" });

/** Rachunek bankowy: spacje i prefiks „PL” są usuwane; zostaje 10–34 cyfr (jak `NrRB` w FA(3)). */
export const bankAccountField = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v.replace(/\s+/g, "").replace(/^PL/i, "") : undefined))
  .refine((v) => v === undefined || /^[0-9]{10,34}$/.test(v), { error: "bank_account_invalid" });

export const tenantProfileSchema = z
  .object({
    name: requiredText("company_name", 200),
    nip,
    addressLine1: optionalText("address_line1", 512),
    addressLine2: optionalText("address_line2", 512),
    bankAccount: bankAccountField,
    vatStatus: z.enum(SELLER_VAT_STATUSES, { error: "vat_status_invalid" }),
    /** Podstawa prawna zwolnienia z VAT (pole `P_19A` FA(3)); wymagana dla `exempt`, zabroniona dla `active`. */
    vatExemptionBasis: optionalText("vat_exemption_basis", 500),
  })
  .refine((p) => p.vatStatus !== "exempt" || p.vatExemptionBasis !== undefined, {
    error: "vat_exemption_basis_required",
    path: ["vatExemptionBasis"],
  })
  .refine((p) => p.vatStatus !== "active" || p.vatExemptionBasis === undefined, {
    error: "vat_exemption_basis_not_allowed",
    path: ["vatExemptionBasis"],
  });
export type TenantProfileInput = z.infer<typeof tenantProfileSchema>;
