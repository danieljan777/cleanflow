import { z } from "zod";
import { isValidNip, normalizeNip } from "./nip.js";

/**
 * Schematy walidacji modułu CRM (klienci i obiekty) – wspólne dla API i formularzy
 * w przeglądarce. Błędy to KODY (np. "name_required"), nie zdania – tłumaczy je frontend.
 */
export const CLIENT_KINDS = ["individual", "company"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

const requiredText = (prefix: string, max: number) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(max, { error: `${prefix}_too_long` });

/** Pole opcjonalne: pusty tekst z formularza ("") traktowany jak brak wartości, nie błąd. */
const optionalText = (prefix: string, max: number) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v !== undefined && v.length > 0 ? v : undefined))
    .refine((v) => v === undefined || v.length <= max, { error: `${prefix}_too_long` });

/** NIP opcjonalny; zapisywany jako 10 cyfr bez separatorów i prefiksu PL (jak przy rejestracji). */
const nip = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? normalizeNip(v) : undefined))
  .refine((v) => v === undefined || isValidNip(v), { error: "nip_invalid" });

const email = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.toLowerCase() : undefined))
  .refine((v) => v === undefined || v.length <= 254, { error: "email_too_long" })
  .refine((v) => v === undefined || z.email().safeParse(v).success, { error: "email_invalid" });

const phone = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v !== undefined && v.length > 0 ? v : undefined))
  .refine((v) => v === undefined || /^[0-9+\-\s()]{6,30}$/.test(v), { error: "phone_invalid" });

/** Klient indywidualny albo firmowy; NIP dopuszczalny WYŁĄCZNIE dla `kind: "company"`. */
export const clientSchema = z
  .object({
    kind: z.enum(CLIENT_KINDS, { error: "kind_invalid" }),
    name: requiredText("name", 200),
    nip,
    email,
    phone,
    notes: optionalText("notes", 2000),
  })
  .refine((v) => v.kind === "company" || v.nip === undefined, {
    path: ["nip"],
    error: "nip_only_for_company",
  });
export type ClientInput = z.infer<typeof clientSchema>;

/** Obiekt (lokalizacja) klienta – jeden klient może mieć wiele adresów. */
export const clientSiteSchema = z.object({
  label: requiredText("label", 200),
  address: requiredText("address", 500),
  accessNotes: optionalText("access_notes", 2000),
});
export type ClientSiteInput = z.infer<typeof clientSiteSchema>;
