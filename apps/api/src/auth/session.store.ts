import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { ValkeyService } from "../infra/valkey.service.js";

/** Sesja wygasa po 7 dniach bez aktywności… */
export const SESSION_IDLE_TTL_S = 7 * 24 * 60 * 60;
/** …i bezwzględnie po 30 dniach od zalogowania. */
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Czas bezczynności odświeżamy najwyżej raz na godzinę (nie przy każdym żądaniu). */
export const SESSION_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export interface SessionData {
  userId: string;
  tenantId: string;
  /** Znaczniki czasu w ms (Date.now()). */
  createdAt: number;
  lastSeenAt: number;
}

/** 32 losowe bajty w base64url = 43 znaki. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/**
 * Sesje w Valkey. Klucz to SHA-256 tokenu – sam token istnieje wyłącznie w ciasteczku
 * przeglądarki, więc wyciek zawartości Valkey nie pozwala podszyć się pod użytkownika.
 */
@Injectable()
export class SessionStore {
  constructor(
    private readonly valkey: ValkeyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  static hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private key(token: string): string {
    return `${this.config.VALKEY_KEY_PREFIX}session:${SessionStore.hashToken(token)}`;
  }

  /**
   * Indeks sesji osoby: zbiór skrótów jej tokenów – potrzebny do „wyloguj wszędzie”
   * (zmiana/reset hasła). Wpisy po wygasłych sesjach są nieszkodliwe (DEL nieistniejącego klucza).
   */
  private userKey(userId: string): string {
    return `${this.config.VALKEY_KEY_PREFIX}user_sessions:${userId}`;
  }

  private sessionKeyFromHash(hash: string): string {
    return `${this.config.VALKEY_KEY_PREFIX}session:${hash}`;
  }

  /** Tworzy NOWĄ sesję (nowy token przy każdym logowaniu – ochrona przed session fixation). */
  async create(userId: string, tenantId: string): Promise<{ token: string; data: SessionData }> {
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    const data: SessionData = { userId, tenantId, createdAt: now, lastSeenAt: now };
    const userKey = this.userKey(userId);
    await this.valkey.client
      .multi()
      .set(this.key(token), JSON.stringify(data), "EX", SESSION_IDLE_TTL_S)
      .sadd(userKey, SessionStore.hashToken(token))
      // indeks żyje tyle, ile najdłużej może żyć najnowsza sesja
      .expire(userKey, Math.ceil(SESSION_MAX_AGE_MS / 1000))
      .exec();
    return { token, data };
  }

  /** Zwraca sesję lub null (brak, wygasła, uszkodzona). Odświeża czas bezczynności. */
  async get(token: string): Promise<SessionData | null> {
    if (!TOKEN_FORMAT.test(token)) return null;
    const key = this.key(token);
    const raw = await this.valkey.client.get(key);
    if (!raw) return null;

    let data: SessionData;
    try {
      data = JSON.parse(raw) as SessionData;
    } catch {
      await this.valkey.client.del(key);
      return null;
    }

    const now = Date.now();
    if (now - data.createdAt > SESSION_MAX_AGE_MS) {
      await this.valkey.client.del(key);
      return null;
    }
    if (now - data.lastSeenAt > SESSION_TOUCH_INTERVAL_MS) {
      data = { ...data, lastSeenAt: now };
      await this.valkey.client.set(key, JSON.stringify(data), "EX", SESSION_IDLE_TTL_S);
    }
    return data;
  }

  /** Zmienia aktywną firmę w istniejącej sesji (bez zmiany czasu wygaśnięcia). */
  async setTenant(token: string, tenantId: string): Promise<boolean> {
    const data = await this.get(token);
    if (!data) return false;
    const r = await this.valkey.client.set(
      this.key(token),
      JSON.stringify({ ...data, tenantId }),
      "KEEPTTL",
      "XX",
    );
    return r === "OK";
  }

  async destroy(token: string): Promise<void> {
    if (!TOKEN_FORMAT.test(token)) return;
    const key = this.key(token);
    const raw = await this.valkey.client.get(key);
    await this.valkey.client.del(key);
    if (!raw) return;
    try {
      const { userId } = JSON.parse(raw) as SessionData;
      await this.valkey.client.srem(this.userKey(userId), SessionStore.hashToken(token));
    } catch {
      // uszkodzony wpis – sama sesja już usunięta
    }
  }

  /**
   * Usuwa wszystkie sesje osoby (np. po zmianie lub resecie hasła).
   * `exceptToken` – sesja, która ma pozostać (bieżące urządzenie). Zwraca liczbę usuniętych sesji.
   */
  async destroyAllForUser(userId: string, exceptToken?: string): Promise<number> {
    const userKey = this.userKey(userId);
    const keep = exceptToken ? SessionStore.hashToken(exceptToken) : null;
    const hashes = (await this.valkey.client.smembers(userKey)).filter((h) => h !== keep);
    if (!hashes.length) return 0;
    const removed = await this.valkey.client.del(...hashes.map((h) => this.sessionKeyFromHash(h)));
    await this.valkey.client.srem(userKey, ...hashes);
    return removed;
  }
}
