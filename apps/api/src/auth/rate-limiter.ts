import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { ValkeyService } from "../infra/valkey.service.js";

export interface RateLimitResult {
  allowed: boolean;
  /** Ile prób zostało w bieżącym oknie (0, gdy limit wyczerpany). */
  remaining: number;
  /** Za ile sekund okno się zresetuje – do nagłówka Retry-After. */
  retryAfterS: number;
}

/**
 * Licznik prób w stałym oknie czasowym (fixed window) w Valkey.
 * INCR + EXPIRE NX w jednej transakcji MULTI: okno startuje przy pierwszej próbie
 * i nie jest przedłużane kolejnymi (atakujący nie „odsunie” odblokowania).
 */
@Injectable()
export class RateLimiter {
  constructor(
    private readonly valkey: ValkeyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private key(name: string): string {
    return `${this.config.VALKEY_KEY_PREFIX}rl:${name}`;
  }

  async hit(name: string, limit: number, windowS: number): Promise<RateLimitResult> {
    const key = this.key(name);
    const res = await this.valkey.client
      .multi()
      .incr(key)
      .expire(key, windowS, "NX")
      .ttl(key)
      .exec();
    if (!res) throw new Error("RateLimiter: transakcja Valkey nie została wykonana");
    const [incrErr, count] = res[0] ?? [];
    const [, ttl] = res[2] ?? [];
    if (incrErr) throw incrErr;

    const n = Number(count);
    const retryAfterS = Math.max(1, Number(ttl));
    return { allowed: n <= limit, remaining: Math.max(0, limit - n), retryAfterS };
  }

  async reset(name: string): Promise<void> {
    await this.valkey.client.del(this.key(name));
  }
}
