import { z } from "zod";
import { INVOICE_LIMITS, invoiceLineSchema } from "./invoices.js";
import { isValidNip, normalizeNip } from "./nip.js";
import { bankAccountField } from "./tenant-profile.js";

/**
 * Szkic faktury (Etap 3, krok 11c-2a): dane wejściowe API i formularzy. Kwot NIE przyjmujemy od klienta:
 * serwer liczy je z pozycji funkcją `calculateInvoice` (ilość, cena netto i stawka na pozycję).
 *
 * - Tworzenie (`POST`): klient jest wymagany; pominięta nazwa i NIP nabywcy są kopiowane z klienta,
 *   pominięty rachunek z profilu firmy. `buyerNip: null` oznacza „bez NIP-u” (np. osoba prywatna).
 * - Edycja (`PUT`): pełne zastąpienie treści szkicu. Pominięte pola opcjonalne są czyszczone, nazwa
 *   nabywcy jest wymagana, a klienta nie da się zmienić (pole `clientId` jest ignorowane).
 */

const requiredText = (prefix: string, max: number) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(max, { error: `${prefix}_too_long` });

/** Tekst opcjonalny: przycięty, pusty i `null` → `undefined`; błąd `<prefix>_too_long` po przekroczeniu limitu. */
const optionalText = (prefix: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `${prefix}_too_long` })
    .nullish()
    .transform((v) => (v === undefined || v === null || v === "" ? undefined : v));

/** Data kalendarzowa `RRRR-MM-DD`; pusta i `null` → `undefined`. */
const isoDate = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v === undefined || v === null || v === "" ? undefined : v))
  .refine((v) => v === undefined || z.iso.date().safeParse(v).success, { error: "date_invalid" });

/** NIP nabywcy: pominięty → `undefined`, `null` lub pusty → `null` (brak NIP-u), inaczej 10 cyfr. */
const buyerNip = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : normalizeNip(v)))
  .refine((v) => v === undefined || v === null || isValidNip(v), { error: "nip_invalid" });

/** Forma płatności jak w FA(3): 1–7. */
const paymentForm = z
  .number({ error: "payment_form_invalid" })
  .int({ error: "payment_form_invalid" })
  .min(1, { error: "payment_form_invalid" })
  .max(7, { error: "payment_form_invalid" })
  .nullish()
  .transform((v) => v ?? undefined);

const lines = z
  .array(invoiceLineSchema)
  .max(INVOICE_LIMITS.maxLines, { error: "lines_too_many" })
  .default([]);

const common = {
  buyerAddressLine1: optionalText("buyer_address_line1", 512),
  buyerAddressLine2: optionalText("buyer_address_line2", 512),
  issueDate: isoDate,
  saleDate: isoDate,
  /** Okres, którego dotyczy faktura (`OkresFa`): obie daty albo żadna. */
  periodFrom: isoDate,
  periodTo: isoDate,
  paymentDueDate: isoDate,
  paymentForm,
  bankAccount: bankAccountField,
  /** Podstawa zwolnienia dla pozycji `zw` (`P_19A`); wymagana przy wystawieniu, jeśli taka pozycja jest. */
  exemptionBasis: optionalText("exemption_basis", 500),
  notes: optionalText("notes", 2000),
  lines,
};

interface Period {
  periodFrom?: string | undefined;
  periodTo?: string | undefined;
}
const periodComplete = (v: Period) => (v.periodFrom === undefined) === (v.periodTo === undefined);
const periodOrdered = (v: Period) =>
  v.periodFrom === undefined || v.periodTo === undefined || v.periodFrom <= v.periodTo;

export const invoiceDraftCreateSchema = z
  .object({
    clientId: z.uuid({ error: "client_id_invalid" }),
    buyerName: optionalText("buyer_name", 512),
    buyerNip,
    ...common,
  })
  .refine(periodComplete, { error: "period_incomplete", path: ["periodTo"] })
  .refine(periodOrdered, { error: "period_invalid", path: ["periodTo"] });
export type InvoiceDraftCreateInput = z.infer<typeof invoiceDraftCreateSchema>;

export const invoiceDraftUpdateSchema = z
  .object({
    buyerName: requiredText("buyer_name", 512),
    buyerNip: buyerNip.transform((v) => v ?? null),
    ...common,
  })
  .refine(periodComplete, { error: "period_incomplete", path: ["periodTo"] })
  .refine(periodOrdered, { error: "period_invalid", path: ["periodTo"] });
export type InvoiceDraftUpdateInput = z.infer<typeof invoiceDraftUpdateSchema>;
