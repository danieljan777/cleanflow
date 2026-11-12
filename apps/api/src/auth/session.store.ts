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

  /** Tworzy NOWĄ sesję (nowy token przy każdym logowaniu – ochrona przed session fixation). */
  async create(userId: string, tenantId: string): Promise<{ token: string; data: SessionData }> {
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    const data: SessionData = { userId, tenantId, createdAt: now, lastSeenAt: now };
    await this.valkey.client.set(this.key(token), JSON.stringify(data), "EX", SESSION_IDLE_TTL_S);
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
    await this.valkey.client.del(this.key(token));
  }
}
