import { describe, expect, it } from "vitest";
import {
  changePasswordSchema,
  fieldErrors,
  LEGAL_DOCUMENTS,
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  mfaDisableSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  registerSchema,
  resetPasswordSchema,
  switchTenantSchema,
} from "./auth.js";

const valid = {
  companyName: "Lśniący Dom",
  fullName: "Anna Wiśniewska",
  email: "anna@example.pl",
  password: "dlugie-haslo-123",
  acceptTerms: true,
};

function errorsOf(schema: typeof registerSchema | typeof loginSchema, input: unknown) {
  const r = schema.safeParse(input);
  return r.success ? {} : fieldErrors(r.error);
}

describe("registerSchema", () => {
  it("przyjmuje poprawne dane", () => {
    expect(registerSchema.safeParse(valid).success).toBe(true);
  });

  it("normalizuje e-mail: spacje na brzegach i wielkie litery", () => {
    const r = registerSchema.parse({ ...valid, email: "  Anna@Example.PL " });
    expect(r.email).toBe("anna@example.pl");
  });

  it("normalizuje NIP z myślnikami i prefiksem PL", () => {
    const r = registerSchema.parse({ ...valid, nip: "PL 526-025-02-74" });
    expect(r.nip).toBe("5260250274");
  });

  it("pusty NIP = brak NIP-u", () => {
    expect(registerSchema.parse({ ...valid, nip: "" }).nip).toBeUndefined();
    expect(registerSchema.parse(valid).nip).toBeUndefined();
  });

  it("odrzuca NIP z błędną sumą kontrolną", () => {
    expect(errorsOf(registerSchema, { ...valid, nip: "5260250275" })).toEqual({
      nip: "nip_invalid",
    });
  });

  it.each([
    [PASSWORD_MIN_LENGTH - 1, "password_too_short"],
    [PASSWORD_MIN_LENGTH, null],
    [PASSWORD_MAX_LENGTH, null],
    [PASSWORD_MAX_LENGTH + 1, "password_too_long"],
  ])("hasło o długości %i → %s", (len, code) => {
    const e = errorsOf(registerSchema, { ...valid, password: "a".repeat(len) });
    expect(e.password ?? null).toBe(code);
  });

  it("długość hasła liczy znaki, nie jednostki UTF-16 (12 emoji to 12 znaków)", () => {
    expect(errorsOf(registerSchema, { ...valid, password: "🧹".repeat(12) })).toEqual({});
  });

  it("emoji złożone (rodzina 👨‍👩‍👧 = 5 punktów kodowych) liczone jako jeden znak", () => {
    // 11 rodzin = 11 znaków → za krótkie; przy liczeniu punktów kodowych byłoby 55 i hasło by przeszło.
    expect(errorsOf(registerSchema, { ...valid, password: "👨‍👩‍👧".repeat(11) })).toEqual({
      password: "password_too_short",
    });
  });

  it("nie przycina hasła – spacje są jego częścią", () => {
    const r = registerSchema.parse({ ...valid, password: "  haslo ze spacjami  " });
    expect(r.password).toBe("  haslo ze spacjami  ");
  });

  it("zwraca kody błędów dla każdego pola, nie zdania", () => {
    expect(errorsOf(registerSchema, {})).toEqual({
      companyName: "company_name_required",
      fullName: "full_name_required",
      email: "email_required",
      password: "password_required",
      acceptTerms: "terms_required",
    });
    expect(errorsOf(registerSchema, { ...valid, companyName: "   ", email: "bez-malpy" })).toEqual({
      companyName: "company_name_required",
      email: "email_invalid",
    });
  });

  it('puste pola z formularza ("" / spacje) → „wymagane”, nie „nieprawidłowe”', () => {
    expect(errorsOf(registerSchema, { ...valid, email: "   ", password: "" })).toEqual({
      email: "email_required",
      password: "password_required",
    });
    expect(errorsOf(loginSchema, { email: "", password: "" })).toEqual({
      email: "email_required",
      password: "password_required",
    });
  });

  it.each([false, "true", undefined])("zgoda musi być dokładnie true (podano %j)", (v) => {
    expect(errorsOf(registerSchema, { ...valid, acceptTerms: v })).toEqual({
      acceptTerms: "terms_required",
    });
  });
});

describe("LEGAL_DOCUMENTS", () => {
  it("wersje w formacie akceptowanym przez bazę (RRRR-MM-DD + przyrostek)", () => {
    for (const d of Object.values(LEGAL_DOCUMENTS)) {
      expect(d.version).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}[a-z0-9.-]*$/);
    }
  });
});

describe("loginSchema", () => {
  it("nie zdradza zasad haseł – krótkie hasło przechodzi walidację", () => {
    expect(loginSchema.safeParse({ email: "a@b.pl", password: "krotkie" }).success).toBe(true);
  });

  it("wymaga hasła i ogranicza bardzo długie dane", () => {
    expect(errorsOf(loginSchema, { email: "a@b.pl", password: "" })).toEqual({
      password: "password_required",
    });
    expect(errorsOf(loginSchema, { email: "a@b.pl", password: "x".repeat(1025) })).toEqual({
      password: "password_too_long",
    });
  });
});

describe("switchTenantSchema", () => {
  it("wymaga UUID", () => {
    expect(switchTenantSchema.safeParse({ tenantId: "nie-uuid" }).success).toBe(false);
    expect(
      switchTenantSchema.safeParse({ tenantId: "0195f4f0-7b1c-7e2a-9b3c-1d2e3f4a5b6c" }).success,
    ).toBe(true);
  });
});

describe("resetPasswordSchema", () => {
  const token = "A".repeat(43);

  it("przyjmuje token 43 znaki base64url i hasło spełniające zasady", () => {
    expect(resetPasswordSchema.safeParse({ token, password: valid.password }).success).toBe(true);
  });

  it("odrzuca token o złym formacie i za krótkie hasło", () => {
    const r = resetPasswordSchema.safeParse({ token: `${token}=`, password: "krotkie" });
    expect(r.success ? {} : fieldErrors(r.error)).toEqual({
      token: "reset_token_invalid",
      password: "password_too_short",
    });
  });
});

describe("changePasswordSchema", () => {
  it("nowe hasło musi różnić się od obecnego", () => {
    const r = changePasswordSchema.safeParse({
      currentPassword: valid.password,
      newPassword: valid.password,
    });
    expect(r.success ? {} : fieldErrors(r.error)).toEqual({
      newPassword: "password_same_as_current",
    });
  });

  it("obecne hasło nie podlega zasadom długości (mogło powstać według starszych reguł)", () => {
    expect(
      changePasswordSchema.safeParse({ currentPassword: "stare", newPassword: valid.password })
        .success,
    ).toBe(true);
  });
});

describe("forgotPasswordSchema", () => {
  it("normalizuje e-mail", () => {
    expect(forgotPasswordSchema.parse({ email: " Ola@X.PL " }).email).toBe("ola@x.pl");
  });
});

describe("mfaCodeSchema", () => {
  it.each([
    ["123456", "123456"],
    [" 123 456 ", "123456"],
    ["abcde-12345", "ABCDE12345"],
    ["ABCDE 12345", "ABCDE12345"],
  ])("przyjmuje %j → %j", (input, expected) => {
    expect(mfaCodeSchema.parse({ code: input }).code).toBe(expected);
  });

  it.each(["12345", "1234567", "", "abcde-1234", "ąbcde-12345"])("odrzuca %j", (input) => {
    const r = mfaCodeSchema.safeParse({ code: input });
    expect(r.success ? {} : fieldErrors(r.error)).toEqual({ code: "mfa_code_invalid" });
  });

  it("wyłączenie 2FA wymaga hasła i kodu", () => {
    const r = mfaDisableSchema.safeParse({});
    expect(r.success ? {} : fieldErrors(r.error)).toEqual({
      password: "password_required",
      code: "mfa_code_required",
    });
  });
});
