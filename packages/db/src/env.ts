import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Trzy role bazy danych z rozdzielonymi obowiązkami:
 * - admin – superużytkownik kontenera; WYŁĄCZNIE do konfiguracji ról (`db:setup-roles`) i baz testowych,
 * - owner – właściciel bazy i tabel; uruchamia migracje,
 * - app   – używany przez API; tylko DML, bez SUPERUSER/BYPASSRLS – podlega RLS.
 */
export type DbRole = "admin" | "owner" | "app";

const ROLE_VARS = {
  admin: ["POSTGRES_USER", "POSTGRES_PASSWORD"],
  owner: ["DB_OWNER_USER", "DB_OWNER_PASSWORD"],
  app: ["DB_APP_USER", "DB_APP_PASSWORD"],
} as const satisfies Record<DbRole, readonly [string, string]>;

export interface DbConnection {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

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

/** Parametry połączenia dla danej roli. Błąd wymienia nazwy brakujących zmiennych, nigdy wartości. */
export function connectionFromEnv(
  role: DbRole,
  env: Record<string, string | undefined> = process.env,
): DbConnection {
  const [userVar, passwordVar] = ROLE_VARS[role];
  const user = env[userVar];
  const password = env[passwordVar];
  const database = env.POSTGRES_DB;

  if (!user || !password || !database) {
    const missing = [
      ...(user ? [] : [userVar]),
      ...(password ? [] : [passwordVar]),
      ...(database ? [] : ["POSTGRES_DB"]),
    ];
    throw new Error(`Brak zmiennych środowiskowych bazy danych: ${missing.join(", ")}`);
  }

  return {
    host: env.POSTGRES_HOST ?? "127.0.0.1",
    port: Number(env.POSTGRES_PORT ?? 5432),
    database,
    user,
    password,
  };
}
