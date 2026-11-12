import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AppConfig } from "../config/config.js";
import { MfaCrypto, MfaDecryptError, RECOVERY_ALPHABET } from "./mfa.crypto.js";

const cfg = (fill: number) =>
  ({ MFA_ENCRYPTION_KEY: Buffer.alloc(32, fill).toString("base64") }) as AppConfig;
const crypto = new MfaCrypto(cfg(1));
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

describe("MfaCrypto – szyfrowanie sekretu TOTP (AES-256-GCM)", () => {
  it("odszyfrowanie daje oryginał; szyfrogram nie zawiera sekretu i pasuje do CHECK w bazie", () => {
    const user = randomUUID();
    const enc = crypto.encrypt(SECRET, user);
    expect(enc).toMatch(/^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]+$/);
    expect(enc).not.toContain(SECRET);
    expect(crypto.decrypt(enc, user)).toBe(SECRET);
  });

  it("dane szyfrogramu po zdekodowaniu base64 też nie zawierają sekretu (to szyfr, nie kodowanie)", () => {
    const [, iv, data] = crypto.encrypt(SECRET, randomUUID()).split(":");
    for (const part of [iv, data]) {
      expect(Buffer.from(part ?? "", "base64url").toString("latin1")).not.toContain(SECRET);
    }
  });

  it("dwa szyfrowania tego samego sekretu różnią się (losowy IV)", () => {
    const user = randomUUID();
    expect(crypto.encrypt(SECRET, user)).not.toBe(crypto.encrypt(SECRET, user));
  });

  it("szyfrogram przeniesiony do innej osoby (AAD) nie da się odszyfrować", () => {
    const enc = crypto.encrypt(SECRET, randomUUID());
    expect(() => crypto.decrypt(enc, randomUUID())).toThrow(MfaDecryptError);
  });

  it("zmiana jednego bajtu danych → wykryta (tag uwierzytelniający)", () => {
    const user = randomUUID();
    const [v, iv, data] = crypto.encrypt(SECRET, user).split(":");
    const bytes = Buffer.from(data ?? "", "base64url");
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    expect(() =>
      crypto.decrypt(`${v ?? ""}:${iv ?? ""}:${bytes.toString("base64url")}`, user),
    ).toThrow(MfaDecryptError);
  });

  it("inny klucz główny → nie odszyfruje", () => {
    const user = randomUUID();
    const enc = crypto.encrypt(SECRET, user);
    expect(() => new MfaCrypto(cfg(2)).decrypt(enc, user)).toThrow(MfaDecryptError);
  });

  it("nieznana wersja lub zły format → MfaDecryptError, nie inny wyjątek", () => {
    const user = randomUUID();
    for (const bad of ["v2:a:b", "smieci", "v1::", `v1:${"A".repeat(16)}:AA`]) {
      expect(() => crypto.decrypt(bad, user)).toThrow(MfaDecryptError);
    }
  });
});

describe("MfaCrypto – kody zapasowe", () => {
  it("10 kodów XXXXX-XXXXX z alfabetu bez mylących znaków, wszystkie różne", () => {
    const codes = crypto.generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    const re = new RegExp(`^[${RECOVERY_ALPHABET}]{5}-[${RECOVERY_ALPHABET}]{5}$`);
    for (const c of codes) expect(c).toMatch(re);
    expect(RECOVERY_ALPHABET).not.toMatch(/[ILOU]/);
  });

  it("HMAC: 32 bajty; zależy od klucza serwera (to nie zwykły SHA-256)", () => {
    const h = crypto.hashRecoveryCode("ABCDE-12345");
    expect(h).toHaveLength(32);
    expect(new MfaCrypto(cfg(2)).hashRecoveryCode("ABCDE-12345").equals(h)).toBe(false);
  });

  it("normalizacja wybacza pomyłki: wielkość liter, myślnik, spacje, O→0, I/L→1", () => {
    const h = crypto.hashRecoveryCode("AB0DE-12345");
    for (const v of ["ab0de12345", "AB0DE 12345", "ABODE-I2345", "ab0de-l2345"]) {
      expect(crypto.hashRecoveryCode(v).equals(h)).toBe(true);
    }
    expect(crypto.hashRecoveryCode("AB0DE-12346").equals(h)).toBe(false);
  });
});
