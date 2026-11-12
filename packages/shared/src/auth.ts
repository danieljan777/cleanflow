import { z } from "zod";
import { isValidNip, normalizeNip } from "./nip.js";

/**
 * Schematy walidacji uwierzytelniania – wspólne dla API i formularzy w przeglądarce.
 *
 * Błędy to KODY (np. "password_too_short"), nie zdania – tłumaczy je frontend (i18n).
 * Zasady haseł wg NIST SP 800-63B: liczy się długość; bez wymogów „duża litera + cyfra”.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Liczba znaków tak, jak widzi je człowiek (grafemy): „ż”, „🧹” czy „👨‍👩‍👧” to po jednym znaku.
 * `[...s]` liczyłby punkty kodowe (👨‍👩‍👧 = 5), a `s.length` – jednostki UTF-16.
 */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const charCount = (s: string) => Array.from(graphemes.segment(s)).length;

const email = z
  .string({ error: "email_required" })
  .trim()
  // Puste pole (formularz wysyła "") to brak adresu, nie „zły adres” – inny komunikat.
  .min(1, { error: "email_required", abort: true })
  .toLowerCase()
  .max(254, { error: "email_too_long" })
  .pipe(z.email({ error: "email_invalid" }));

const name = (prefix: string) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(200, { error: `${prefix}_too_long` });

const newPassword = z
  .string({ error: "password_required" })
  .min(1, { error: "password_required", abort: true })
  .refine((p) => charCount(p) >= PASSWORD_MIN_LENGTH, { error: "password_too_short" })
  .refine((p) => charCount(p) <= PASSWORD_MAX_LENGTH, { error: "password_too_long" });

/** NIP opcjonalny; zapisywany jako 10 cyfr bez separatorów i prefiksu PL. */
const nip = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? normalizeNip(v) : undefined))
  .refine((v) => v === undefined || isValidNip(v), { error: "nip_invalid" });

/**
 * Aktualne wersje dokumentów prawnych. Zmiana treści = nowa wersja (data + przyrostek).
 * Wersję zapisuje SERWER przy rejestracji – przeglądarka tylko potwierdza akceptację.
 */
export const LEGAL_DOCUMENTS = {
  terms: { version: "2026-11-12-robocza" },
  privacy: { version: "2026-11-12-robocza" },
} as const;

export const registerSchema = z.object({
  companyName: name("company_name"),
  nip,
  fullName: name("full_name"),
  email,
  password: newPassword,
  /** Akceptacja regulaminu i polityki prywatności – wymagana (RODO: rozliczalność). */
  acceptTerms: z.literal(true, { error: "terms_required" }),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email,
  // Przy logowaniu nie zdradzamy zasad haseł – tylko limit chroniący przed bardzo długimi danymi.
  password: z
    .string({ error: "password_required" })
    .min(1, { error: "password_required" })
    .max(1024, { error: "password_too_long" }),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const switchTenantSchema = z.object({
  tenantId: z.uuid({ error: "tenant_id_invalid" }),
});
export type SwitchTenantInput = z.infer<typeof switchTenantSchema>;

export const forgotPasswordSchema = z.object({ email });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/** Token resetu z linku w e-mailu: 32 losowe bajty w base64url (43 znaki). */
export const resetPasswordSchema = z.object({
  token: z
    .string({ error: "reset_token_invalid" })
    .regex(/^[A-Za-z0-9_-]{43}$/, { error: "reset_token_invalid" }),
  password: newPassword,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: "password_required" })
      .min(1, { error: "password_required" })
      .max(1024, { error: "password_too_long" }),
    newPassword,
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ["newPassword"],
    error: "password_same_as_current",
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * Kod 2FA: 6 cyfr z aplikacji albo kod zapasowy (10 znaków; myślnik i spacje dowolne,
 * wielkość liter bez znaczenia). Normalizacja: bez spacji i myślników, wielkie litery.
 */
const mfaCode = z
  .string({ error: "mfa_code_required" })
  .transform((s) => s.replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().regex(/^(\d{6}|[0-9A-Z]{10})$/, { error: "mfa_code_invalid" }));

export const mfaCodeSchema = z.object({ code: mfaCode });
export type MfaCodeInput = z.infer<typeof mfaCodeSchema>;

/** Wyłączenie 2FA wymaga hasła ORAZ kodu – samo przejęte urządzenie z sesją nie wystarczy. */
export const mfaDisableSchema = z.object({
  password: z
    .string({ error: "password_required" })
    .min(1, { error: "password_required" })
    .max(1024, { error: "password_too_long" }),
  code: mfaCode,
});
export type MfaDisableInput = z.infer<typeof mfaDisableSchema>;

/** Zamienia błąd walidacji na mapę „pole → kod błędu” (pierwszy błąd każdego pola). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.join(".") || "_";
    out[field] ??= issue.message;
  }
  return out;
}
