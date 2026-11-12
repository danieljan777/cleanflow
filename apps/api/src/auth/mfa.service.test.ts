import { Secret, TOTP } from "otpauth";
import { describe, expect, it } from "vitest";
import { MfaService, TOTP_PARAMS } from "./mfa.service.js";

// RFC 6238, dodatek B: sekret ASCII "12345678901234567890", SHA-1.
const RFC_SECRET = Secret.fromLatin1("12345678901234567890");

describe("TOTP – zgodność ze standardem", () => {
  it.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
  ])("RFC 6238: czas %i s → %s (8 cyfr)", (t, expected) => {
    expect(
      TOTP.generate({
        secret: RFC_SECRET,
        algorithm: "SHA1",
        digits: 8,
        period: 30,
        timestamp: t * 1000,
      }),
    ).toBe(expected);
  });

  it("aplikacja używa 6 cyfr, SHA-1, 30 s (Google Authenticator, Aegis, 1Password)", () => {
    expect(TOTP_PARAMS).toEqual({ algorithm: "SHA1", digits: 6, period: 30 });
  });
});

describe("MfaService.matchStep – okno czasowe", () => {
  const secret = new Secret({ size: 20 });
  const now = 1_800_000_000_000;
  const codeAt = (ms: number) => TOTP.generate({ secret, ...TOTP_PARAMS, timestamp: ms });
  const stepAt = (ms: number) => Math.floor(ms / 1000 / 30);

  it("kod bieżący → numer bieżącego okna", () => {
    expect(MfaService.matchStep(secret.base32, codeAt(now), now)).toBe(stepAt(now));
  });

  it("kod sprzed 30 s i za 30 s (rozjazd zegarów) → akceptowany ze swoim numerem okna", () => {
    expect(MfaService.matchStep(secret.base32, codeAt(now - 30_000), now)).toBe(stepAt(now) - 1);
    expect(MfaService.matchStep(secret.base32, codeAt(now + 30_000), now)).toBe(stepAt(now) + 1);
  });

  it("kod sprzed 90 s → odrzucony", () => {
    expect(MfaService.matchStep(secret.base32, codeAt(now - 90_000), now)).toBeNull();
  });

  it("kod z innego sekretu → odrzucony", () => {
    const other = new Secret({ size: 20 });
    expect(
      MfaService.matchStep(
        secret.base32,
        TOTP.generate({ secret: other, ...TOTP_PARAMS, timestamp: now }),
        now,
      ),
    ).toBeNull();
  });
});
