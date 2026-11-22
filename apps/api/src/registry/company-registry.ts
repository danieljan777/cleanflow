import type { CompanyLookup } from "@cleanflow/shared";

/**
 * Źródło danych firm po NIP (krok 9a). Interfejs, bo źródło może się zmienić pod nogami (MF
 * przeniósł adres API w październiku 2026, a stary wygasa 1.12.2026) i bo planowane jest drugie
 * źródło (GUS REGON) – serwis i kontroler nie znają konkretnej implementacji.
 */
export type RegistryRecord = Omit<CompanyLookup, "fetchedAt">;

export interface CompanyRegistry {
  /**
   * @param nip  10 cyfr (już zwalidowane przez wywołującego).
   * @param date dzień „YYYY-MM-DD”, na który pytamy o stan (czas warszawski).
   * @returns `null`, gdy rejestr nie zna tego NIP-u.
   * @throws RegistryRateLimitedError gdy rejestr odmawia z powodu limitu zapytań.
   * @throws RegistryUnavailableError przy każdej innej awarii (sieć, czas, kod HTTP, format).
   */
  lookupByNip(nip: string, date: string): Promise<RegistryRecord | null>;
}

/** Token wstrzykiwania implementacji w NestJS. */
export const COMPANY_REGISTRY = Symbol("COMPANY_REGISTRY");

/** Rejestr odmówił z powodu limitu zapytań (np. dobowego limitu adresu IP). */
export class RegistryRateLimitedError extends Error {
  override name = "RegistryRateLimitedError";
}

/** Rejestr nieosiągalny, zbyt wolny albo odpowiedział czymś, czego nie rozumiemy. */
export class RegistryUnavailableError extends Error {
  override name = "RegistryUnavailableError";
}
