import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { ValkeyService } from "../infra/valkey.service.js";

/** Czas na wpisanie kodu 2FA po poprawnym haśle. */
export const MFA_CHALLENGE_TTL_S = 5 * 60;
/** Prób kodu w jednym wyzwaniu; potem trzeba zalogować się od nowa (hasłem). */
export const MFA_CHALLENGE_ATTEMPTS = 5;

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export interface MfaChallenge {
  userId: string;
  tenantId: string;
}

/**
 * Etap pośredni logowania z 2FA: „hasło poprawne, czekam na kod”. To NIE jest sesja –
 * AuthGuard go nie zna, więc z samym tokenem wyzwania nie da się wywołać żadnego endpointu
 * poza /auth/mfa/verify. W Valkey tylko SHA-256 tokenu (jak w sesjach).
 */
@Injectable()
export class MfaChallengeStore {
  constructor(
    private readonly valkey: ValkeyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private key(token: string): string {
    const hash = createHash("sha256").update(token).digest("hex");
    return `${this.config.VALKEY_KEY_PREFIX}mfa_challenge:${hash}`;
  }

  async create(challenge: MfaChallenge): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const key = this.key(token);
    await this.valkey.client
      .multi()
      .hset(key, { userId: challenge.userId, tenantId: challenge.tenantId, attempts: "0" })
      .expire(key, MFA_CHALLENGE_TTL_S)
      .exec();
    return token;
  }

  /**
   * Rejestruje próbę kodu i zwraca wyzwanie albo null (brak, wygasło, wyczerpane próby –
   * wtedy wyzwanie jest usuwane). HINCRBY jest atomowe: równoległe próby liczą się wszystkie.
   */
  async attempt(token: string): Promise<MfaChallenge | null> {
    if (!TOKEN_FORMAT.test(token)) return null;
    const key = this.key(token);
    if (!(await this.valkey.client.exists(key))) return null;
    const attempts = await this.valkey.client.hincrby(key, "attempts", 1);
    if (attempts > MFA_CHALLENGE_ATTEMPTS) {
      await this.valkey.client.del(key);
      return null;
    }
    const { userId, tenantId } = await this.valkey.client.hgetall(key);
    if (!userId || !tenantId) return null;
    return { userId, tenantId };
  }

  /** Jednorazowe zakończenie: true tylko dla pierwszego wywołania (DEL zwraca 1 raz). */
  async consume(token: string): Promise<boolean> {
    if (!TOKEN_FORMAT.test(token)) return false;
    return (await this.valkey.client.del(this.key(token))) === 1;
  }
}
