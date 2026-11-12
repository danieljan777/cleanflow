import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
} from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.js";

/** Alfabet Crockford Base32: bez I, L, O, U – nie da się pomylić 0/O ani 1/I/L przy przepisywaniu. */
export const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const VERSION = "v1";

export class MfaDecryptError extends Error {
  override name = "MfaDecryptError";
  constructor() {
    super("Nie można odszyfrować sekretu 2FA (zły klucz, uszkodzone dane lub cudzy wiersz)");
  }
}

/**
 * Kryptografia 2FA. Z jednego klucza głównego (MFA_ENCRYPTION_KEY) HKDF wyprowadza dwa
 * niezależne klucze – do szyfrowania sekretów i do HMAC kodów zapasowych – żeby żaden
 * klucz nie służył do dwóch celów.
 */
@Injectable()
export class MfaCrypto {
  private readonly encKey: Buffer;
  private readonly hmacKey: Buffer;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const master = Buffer.from(config.MFA_ENCRYPTION_KEY, "base64");
    const derive = (info: string) =>
      Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), info, 32));
    this.encKey = derive("cleanflow:mfa:secret:v1");
    this.hmacKey = derive("cleanflow:mfa:recovery:v1");
  }

  /**
   * AES-256-GCM. AAD = userId: szyfrogram jest „przypięty” do osoby – skopiowany do cudzego
   * wiersza nie da się odszyfrować. Format: `v1:<iv base64url>:<dane+tag base64url>`.
   */
  encrypt(plain: string, userId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encKey, iv);
    cipher.setAAD(Buffer.from(userId, "utf8"));
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final(), cipher.getAuthTag()]);
    return `${VERSION}:${iv.toString("base64url")}:${data.toString("base64url")}`;
  }

  decrypt(enc: string, userId: string): string {
    const [version, ivB64, dataB64] = enc.split(":");
    if (version !== VERSION || !ivB64 || !dataB64) throw new MfaDecryptError();
    const iv = Buffer.from(ivB64, "base64url");
    const data = Buffer.from(dataB64, "base64url");
    if (iv.length !== 12 || data.length < 17) throw new MfaDecryptError();
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.encKey, iv);
      decipher.setAAD(Buffer.from(userId, "utf8"));
      decipher.setAuthTag(data.subarray(data.length - 16));
      return Buffer.concat([
        decipher.update(data.subarray(0, data.length - 16)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new MfaDecryptError();
    }
  }

  /** Kody zapasowe w formacie `XXXXX-XXXXX` (50 bitów losowości każdy). */
  generateRecoveryCodes(count: number): string[] {
    return Array.from({ length: count }, () => {
      const chars = Array.from(
        { length: 10 },
        () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)],
      ).join("");
      return `${chars.slice(0, 5)}-${chars.slice(5)}`;
    });
  }

  /**
   * HMAC-SHA256 kodu zapasowego. Normalizacja wybacza typowe pomyłki przy przepisywaniu:
   * wielkość liter, spacje, myślniki, O→0, I/L→1.
   */
  hashRecoveryCode(code: string): Buffer {
    const normalized = code
      .toUpperCase()
      .replace(/[\s-]/g, "")
      .replace(/O/g, "0")
      .replace(/[IL]/g, "1");
    return createHmac("sha256", this.hmacKey).update(normalized).digest();
  }
}
