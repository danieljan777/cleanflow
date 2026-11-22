import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { type CompanyLookup, isValidNip, normalizeNip } from "@cleanflow/shared";
import { isDemoTenant } from "../auth/demo-lock.js";
import { ApiError, RateLimitedError } from "../auth/errors.js";
import { RateLimiter } from "../auth/rate-limiter.js";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { DatabaseService } from "../infra/database.service.js";
import { ValkeyService } from "../infra/valkey.service.js";
import {
  COMPANY_REGISTRY,
  type CompanyRegistry,
  RegistryRateLimitedError,
  RegistryUnavailableError,
} from "./company-registry.js";

const TIME_ZONE = "Europe/Warsaw";
const FOUND_TTL_S = 24 * 60 * 60;
/** Brak NIP-u w rejestrze też zapamiętujemy (krócej): ponawianie tego samego pytania zjadałoby budżet. */
const MISSING_TTL_S = 60 * 60;
const TENANT_WINDOW_S = 60 * 60;

const DAY_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const CLOCK_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Dzień kalendarzowy „YYYY-MM-DD” w Warszawie – tak liczy dobę rejestr MF (limit do północy). */
export function warsawDay(now: Date): string {
  return DAY_FORMAT.format(now);
}

/** Ile sekund zostało do północy w Warszawie (min. 60 s – nie obiecujemy „za 0 sekund”). */
export function secondsToWarsawMidnight(now: Date): number {
  const [h = 0, m = 0, s = 0] = CLOCK_FORMAT.format(now).split(":").map(Number);
  return Math.max(60, 24 * 3600 - (h * 3600 + m * 60 + s));
}

type CacheEntry = { missing: true } | { missing?: false; record: CompanyLookup };

/**
 * Dane firmy po NIP z rejestru (krok 9a). Rejestr MF pozwala na 100 zapytań dziennie (metoda
 * „search”), więc budżet jest zasobem współdzielonym i chronionym warstwami:
 *  1. cache po NIP w Valkey (doba; brak w rejestrze – godzina),
 *  2. limit na firmę (zapytania z chybionym cache na godzinę),
 *  3. dzienny budżet całej aplikacji (z zapasem względem limitu MF),
 *  4. „bezpiecznik”: gdy MF sam odmówi z powodu limitu, do północy nie pytamy go więcej.
 * Konto demo jest wyłączone – jego dane logowania są publiczne, więc ktokolwiek mógłby wyczerpać
 * wspólny budżet. Cache działa „best effort”: awaria Valkey nie blokuje wyszukiwania.
 */
@Injectable()
export class RegistryService {
  private readonly logger = new Logger(RegistryService.name);

  constructor(
    @Inject(COMPANY_REGISTRY) private readonly registry: CompanyRegistry,
    private readonly valkey: ValkeyService,
    private readonly limiter: RateLimiter,
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async lookup(tenantId: string, rawNip: string): Promise<CompanyLookup> {
    if (!isValidNip(rawNip)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", { nip: "nip_invalid" });
    }
    const nip = normalizeNip(rawNip);
    if (await isDemoTenant(this.db, tenantId)) {
      throw new ApiError(HttpStatus.FORBIDDEN, "registry.demo_unavailable");
    }

    const cached = await this.cacheGet(nip);
    if (cached) {
      if (cached.missing) throw new ApiError(HttpStatus.NOT_FOUND, "registry.not_found");
      return cached.record;
    }

    const now = new Date();
    const day = warsawDay(now);
    const untilMidnight = secondsToWarsawMidnight(now);
    const busy = () => new RateLimitedError("registry.rate_limited", untilMidnight);

    if (await this.isBlocked(day)) throw busy();
    const mine = await this.limiter.hit(
      `registry:tenant:${tenantId}`,
      this.config.REGISTRY_TENANT_LIMIT_PER_HOUR,
      TENANT_WINDOW_S,
    );
    if (!mine.allowed) throw new RateLimitedError("registry.rate_limited", mine.retryAfterS);
    const budget = await this.limiter.hit(
      `registry:mf:${day}`,
      this.config.MF_VAT_DAILY_BUDGET,
      2 * 24 * 60 * 60,
    );
    if (!budget.allowed) throw busy();

    let found;
    try {
      found = await this.registry.lookupByNip(nip, day);
    } catch (e) {
      if (e instanceof RegistryRateLimitedError) {
        await this.markBlocked(day, untilMidnight);
        throw busy();
      }
      if (e instanceof RegistryUnavailableError) {
        throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, "registry.unavailable");
      }
      throw e;
    }

    if (!found) {
      await this.cacheSet(nip, { missing: true }, MISSING_TTL_S);
      throw new ApiError(HttpStatus.NOT_FOUND, "registry.not_found");
    }
    const record: CompanyLookup = { ...found, fetchedAt: now.toISOString() };
    await this.cacheSet(nip, { record }, FOUND_TTL_S);
    return record;
  }

  private cacheKey(nip: string): string {
    return `${this.config.VALKEY_KEY_PREFIX}registry:nip:${nip}`;
  }

  private blockedKey(day: string): string {
    return `${this.config.VALKEY_KEY_PREFIX}registry:mf-blocked:${day}`;
  }

  private async cacheGet(nip: string): Promise<CacheEntry | null> {
    try {
      const raw = await this.valkey.client.get(this.cacheKey(nip));
      return raw ? (JSON.parse(raw) as CacheEntry) : null;
    } catch (e) {
      this.logger.warn(`Cache rejestru: odczyt nieudany (${(e as Error).message})`);
      return null;
    }
  }

  private async cacheSet(nip: string, entry: CacheEntry, ttlS: number): Promise<void> {
    try {
      await this.valkey.client.set(this.cacheKey(nip), JSON.stringify(entry), "EX", ttlS);
    } catch (e) {
      this.logger.warn(`Cache rejestru: zapis nieudany (${(e as Error).message})`);
    }
  }

  private async isBlocked(day: string): Promise<boolean> {
    try {
      return (await this.valkey.client.get(this.blockedKey(day))) !== null;
    } catch {
      return false;
    }
  }

  private async markBlocked(day: string, ttlS: number): Promise<void> {
    try {
      await this.valkey.client.set(this.blockedKey(day), "1", "EX", ttlS);
    } catch (e) {
      this.logger.warn(`Rejestr: nie zapisano blokady do północy (${(e as Error).message})`);
    }
  }
}
