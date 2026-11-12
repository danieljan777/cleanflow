import { describe, expect, it } from "vitest";
import {
  fieldErrors,
  loginSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  registerSchema,
  switchTenantSchema,
} from "./auth.js";

const valid = {
  companyName: "Lśniący Dom",
  fullName: "Anna Wiśniewska",
  email: "anna@example.pl",
  password: "dlugie-haslo-123",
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
    });
    expect(errorsOf(registerSchema, { ...valid, companyName: "   ", email: "bez-malpy" })).toEqual({
      companyName: "company_name_required",
      email: "email_invalid",
    });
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
