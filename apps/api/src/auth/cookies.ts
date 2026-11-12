import type { CookieOptions } from "express";
import type { AppConfig } from "../config/config.js";
import { MFA_CHALLENGE_TTL_S } from "./mfa.challenge.js";
import { SESSION_MAX_AGE_MS } from "./session.store.js";

/**
 * Nazwa ciasteczka sesji. Z HTTPS używamy prefiksu `__Host-`: przeglądarka przyjmie je tylko
 * z atrybutem Secure, bez Domain i z Path=/ – subdomena nie może go nadpisać (cookie tossing).
 */
export function sessionCookieName(config: AppConfig): string {
  return config.SESSION_COOKIE_SECURE ? "__Host-cf_session" : "cf_session";
}

export function sessionCookieOptions(config: AppConfig): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: config.SESSION_COOKIE_SECURE,
    path: "/",
    maxAge: SESSION_MAX_AGE_MS,
  };
}

/** Ciasteczko etapu pośredniego logowania (hasło OK, czekamy na kod 2FA). */
export function mfaCookieName(config: AppConfig): string {
  return config.SESSION_COOKIE_SECURE ? "__Host-cf_mfa" : "cf_mfa";
}

export function mfaCookieOptions(config: AppConfig): CookieOptions {
  return { ...sessionCookieOptions(config), maxAge: MFA_CHALLENGE_TTL_S * 1000 };
}

/** Opcje do usunięcia ciasteczka (bez maxAge – inaczej Express ustawiłby nowe wygaśnięcie). */
export function clearOptions(options: CookieOptions): CookieOptions {
  return { ...options, maxAge: undefined };
}

/** Odczyt jednego ciasteczka z nagłówka `Cookie` (bez dodatkowej biblioteki). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
