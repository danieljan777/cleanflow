import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type pg from "pg";

const REQUIRED = ["POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB"] as const;

/**
 * Poza produkcją wczytuje .env z katalogu głównego repozytorium.
 * Zmienne ustawione już w środowisku mają pierwszeństwo.
 */
export function loadRootEnv(): void {
  if (process.env.NODE_ENV === "production") return;
  // src/ lub dist/ → 3 poziomy w górę = katalog główny repozytorium
  const file = fileURLToPath(new URL("../../../.env", import.meta.url));
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Parametry połączenia z PostgreSQL ze zmiennych środowiskowych. Błąd wymienia nazwy, nie wartości. */
export function connectionFromEnv(
  env: Record<string, string | undefined> = process.env,
): pg.PoolConfig {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Brak zmiennych środowiskowych bazy danych: ${missing.join(", ")}`);
  }
  return {
    host: env.POSTGRES_HOST ?? "127.0.0.1",
    port: Number(env.POSTGRES_PORT ?? 5432),
    user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    database: env.POSTGRES_DB,
  };
}
