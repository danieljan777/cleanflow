import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { Secret, TOTP } from "otpauth";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { DatabaseService } from "../infra/database.service.js";
import { ValkeyService } from "../infra/valkey.service.js";
import { ApiError, TooManyAttemptsError } from "./errors.js";
import { MfaCrypto } from "./mfa.crypto.js";
import { RateLimiter } from "./rate-limiter.js";

/** Standard zgodny z Google Authenticator, Aegis, 1Password, Microsoft Authenticator. */
export const TOTP_PARAMS = { algorithm: "SHA1", digits: 6, period: 30 } as const;
/** ±1 okno (±30 s) na rozjazd zegarów telefonu i serwera. */
export const TOTP_WINDOW = 1;
export const RECOVERY_CODES_COUNT = 10;
/** Ile czasu ma osoba na zeskanowanie QR i wpisanie pierwszego kodu. */
export const SETUP_TTL_S = 10 * 60;
/** Limit prób kodu przy konfiguracji 2FA (włącz, wyłącz, nowe kody). */
export const MFA_LIMIT = { key: "mfa:user", limit: 5, windowS: 15 * 60 } as const;
/**
 * Limit prób kodu przy logowaniu – na OSOBĘ, ponad limitem jednego wyzwania (5): zaczynanie
 * logowania od nowa nie daje kolejnych prób bez końca.
 */
export const MFA_LOGIN_LIMIT = { key: "mfa-login:user", limit: 10, windowS: 15 * 60 } as const;
type MfaLimit = typeof MFA_LIMIT | typeof MFA_LOGIN_LIMIT;

export interface MfaStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
  /** 2FA obowiązkowe (właściciel prawdziwej, nie-demo firmy). */
  required: boolean;
  /** Do kiedy trzeba włączyć 2FA (ISO 8601); null, gdy nieobowiązkowe. */
  deadline: string | null;
  /** Termin minął, a 2FA nadal wyłączone – dostęp ograniczony do konfiguracji 2FA. */
  blocked: boolean;
}

const isTotpCode = (code: string) => /^\d{6}$/.test(code);

@Injectable()
export class MfaService {
  constructor(
    private readonly db: DatabaseService,
    private readonly valkey: ValkeyService,
    private readonly crypto: MfaCrypto,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Numer 30-sekundowego okna, z którego pochodzi poprawny kod; null = kod błędny. */
  static matchStep(secretBase32: string, code: string, now = Date.now()): number | null {
    const delta = TOTP.validate({
      token: code,
      secret: Secret.fromBase32(secretBase32),
      ...TOTP_PARAMS,
      window: TOTP_WINDOW,
      timestamp: now,
    });
    if (delta === null) return null;
    return TOTP.counter({ period: TOTP_PARAMS.period, timestamp: now }) + delta;
  }

  private setupKey(userId: string) {
    return `${this.config.VALKEY_KEY_PREFIX}mfa_setup:${userId}`;
  }

  private async enforceLimit(userId: string, l: MfaLimit = MFA_LIMIT) {
    const r = await this.limiter.hit(`${l.key}:${userId}`, l.limit, l.windowS);
    if (!r.allowed) throw new TooManyAttemptsError(r.retryAfterS);
  }

  /** Stan 2FA i obowiązek dla właściciela (wariant a: MFA_OWNER_GRACE_DAYS dni na włączenie). */
  async status(userId: string, now = Date.now()): Promise<MfaStatus> {
    const { rows } = await this.db.pool.query<{
      enabled: boolean;
      recovery_codes_left: number;
      owner_since: Date | null;
    }>("select * from auth.mfa_policy($1)", [userId]);
    const r = rows[0];
    const enabled = r?.enabled ?? false;
    const ownerSince = r?.owner_since ?? null;
    const deadline = ownerSince
      ? new Date(ownerSince.getTime() + this.config.MFA_OWNER_GRACE_DAYS * 86_400_000)
      : null;
    return {
      enabled,
      recoveryCodesLeft: r?.recovery_codes_left ?? 0,
      required: deadline !== null,
      deadline: deadline?.toISOString() ?? null,
      blocked: deadline !== null && !enabled && now > deadline.getTime(),
    };
  }

  /**
   * Początek konfiguracji: nowy sekret (160 bitów) czeka 10 minut w Valkey – zaszyfrowany,
   * jak w bazie. Zwraca adres otpauth:// (frontend rysuje z niego kod QR) i sekret do
   * ręcznego wpisania. Ponowne wywołanie zastępuje poprzedni, niedokończony sekret.
   */
  async setup(userId: string, email: string): Promise<{ otpauthUri: string; secret: string }> {
    if ((await this.status(userId)).enabled) {
      throw new ApiError(HttpStatus.CONFLICT, "auth.mfa_already_enabled");
    }
    const secret = new Secret({ size: 20 });
    const totp = new TOTP({ issuer: "CleanFlow", label: email, secret, ...TOTP_PARAMS });
    await this.valkey.client.set(
      this.setupKey(userId),
      this.crypto.encrypt(secret.base32, userId),
      "EX",
      SETUP_TTL_S,
    );
    return { otpauthUri: totp.toString(), secret: secret.base32 };
  }

  /** Potwierdzenie pierwszym kodem z aplikacji → 2FA włączone, zwraca kody zapasowe (raz). */
  async enable(userId: string, code: string): Promise<string[]> {
    await this.enforceLimit(userId);
    const enc = await this.valkey.client.get(this.setupKey(userId));
    if (!enc) throw new ApiError(HttpStatus.BAD_REQUEST, "auth.mfa_setup_expired");

    const step = isTotpCode(code)
      ? MfaService.matchStep(this.crypto.decrypt(enc, userId), code)
      : null;
    if (step === null) throw new ApiError(HttpStatus.BAD_REQUEST, "auth.mfa_code_invalid");

    const codes = this.crypto.generateRecoveryCodes(RECOVERY_CODES_COUNT);
    const { rows } = await this.db.pool.query<{ ok: boolean }>(
      "select auth.mfa_enable($1, $2, $3, $4) as ok",
      [userId, enc, codes.map((c) => this.crypto.hashRecoveryCode(c)), step],
    );
    if (!rows[0]?.ok) throw new ApiError(HttpStatus.CONFLICT, "auth.mfa_already_enabled");

    await this.valkey.client.del(this.setupKey(userId));
    await this.limiter.reset(`${MFA_LIMIT.key}:${userId}`);
    return codes;
  }

  /**
   * Sprawdza kod z aplikacji ALBO kod zapasowy i go ZUŻYWA (drugi raz nie zadziała).
   * Błędny kod → 400 `auth.mfa_code_invalid`; za dużo prób → 429.
   */
  async verify(userId: string, code: string, limit: MfaLimit = MFA_LIMIT): Promise<void> {
    await this.enforceLimit(userId, limit);
    const ok = isTotpCode(code)
      ? await this.useTotp(userId, code)
      : await this.useRecoveryCode(userId, code);
    if (!ok) throw new ApiError(HttpStatus.BAD_REQUEST, "auth.mfa_code_invalid");
    await this.limiter.reset(`${limit.key}:${userId}`);
  }

  private async useTotp(userId: string, code: string): Promise<boolean> {
    const { rows } = await this.db.pool.query<{ secret_enc: string }>(
      "select secret_enc from auth.mfa_get($1)",
      [userId],
    );
    const enc = rows[0]?.secret_enc;
    if (!enc) return false;
    const step = MfaService.matchStep(this.crypto.decrypt(enc, userId), code);
    if (step === null) return false;
    // Atomowo w bazie: okno musi być nowsze niż ostatnio użyte (ochrona przed powtórzeniem).
    const used = await this.db.pool.query<{ ok: boolean }>(
      "select auth.mfa_use_step($1, $2) as ok",
      [userId, step],
    );
    return used.rows[0]?.ok ?? false;
  }

  private async useRecoveryCode(userId: string, code: string): Promise<boolean> {
    const { rows } = await this.db.pool.query<{ ok: boolean }>(
      "select auth.mfa_use_recovery_code($1, $2) as ok",
      [userId, this.crypto.hashRecoveryCode(code)],
    );
    return rows[0]?.ok ?? false;
  }

  private async requireEnabled(userId: string) {
    if (!(await this.status(userId)).enabled) {
      throw new ApiError(HttpStatus.CONFLICT, "auth.mfa_not_enabled");
    }
  }

  /** Wyłączenie – hasło sprawdza kontroler (AuthService), tu kod 2FA. */
  async disable(userId: string, code: string): Promise<void> {
    await this.requireEnabled(userId);
    await this.verify(userId, code);
    await this.db.pool.query("select auth.mfa_disable($1)", [userId]);
  }

  /** Nowy komplet kodów zapasowych; stare przestają działać. */
  async regenerateRecoveryCodes(userId: string, code: string): Promise<string[]> {
    await this.requireEnabled(userId);
    await this.verify(userId, code);
    const codes = this.crypto.generateRecoveryCodes(RECOVERY_CODES_COUNT);
    const { rows } = await this.db.pool.query<{ ok: boolean }>(
      "select auth.mfa_replace_recovery_codes($1, $2) as ok",
      [userId, codes.map((c) => this.crypto.hashRecoveryCode(c))],
    );
    if (!rows[0]?.ok) throw new ApiError(HttpStatus.CONFLICT, "auth.mfa_not_enabled");
    return codes;
  }
}
