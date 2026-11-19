import { z } from "zod";

/**
 * Schemat walidacji kartotek pracowników (Etap 2, krok 4) – wspólny dla API i formularzy.
 * Stawka w GROSZACH (jak cena usługi) – przeliczenie zł↔grosze robi warstwa formularza.
 */
export const EMPLOYMENT_TYPES = ["umowa_o_prace", "zlecenie", "b2b", "inne"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const RATE_TYPES = ["hourly", "piece"] as const;
export type RateType = (typeof RATE_TYPES)[number];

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

const qualificationItem = requiredText("qualification_item", 100);
const languageItem = requiredText("language_item", 50);

export const employeeSchema = z.object({
  fullName: requiredText("full_name", 200),
  employmentType: z.enum(EMPLOYMENT_TYPES, { error: "employment_type_invalid" }),
  rateType: z.enum(RATE_TYPES, { error: "rate_type_invalid" }),
  rateCents: z
    .number({ error: "rate_required" })
    .int({ error: "rate_invalid" })
    .min(0, { error: "rate_invalid" })
    .max(100_000_000, { error: "rate_too_large" }),
  qualifications: z
    .array(qualificationItem)
    .max(30, { error: "qualifications_too_long" })
    .default([]),
  languages: z.array(languageItem).max(20, { error: "languages_too_long" }).default([]),
  phone,
  email,
  active: z.boolean().default(true),
  notes: optionalText("notes", 2000),
});
export type EmployeeInput = z.infer<typeof employeeSchema>;

/** Dokument pracownika z terminem ważności (badania, szkolenie BHP, zezwolenie na pracę). */
export const employeeDocumentSchema = z.object({
  label: requiredText("doc_label", 200),
  expiresAt: z.iso.date({ error: "expires_at_invalid" }),
  notes: optionalText("notes", 2000),
});
export type EmployeeDocumentInput = z.infer<typeof employeeDocumentSchema>;
