import "server-only";
import { headers } from "next/headers";

/**
 * Zapytania do API z serwera Next.js (komponenty serwerowe). Przekazujemy ciasteczka
 * użytkownika – API widzi tę samą sesję co przeglądarka. Przeglądarka używa `/api/*`.
 */
const API_URL = process.env.API_URL ?? "http://127.0.0.1:3001";

export async function apiServerFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const incoming = await headers();
  const forwarded = new Headers(init.headers);
  const cookie = incoming.get("cookie");
  if (cookie) forwarded.set("cookie", cookie);
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: forwarded,
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(5_000),
  });
}

/** Czy API odpowiada (GET /health = 200). Nie rzuca wyjątku – do wyświetlenia stanu. */
export async function apiIsUp(): Promise<boolean> {
  try {
    return (await apiServerFetch("/health")).ok;
  } catch {
    return false;
  }
}
