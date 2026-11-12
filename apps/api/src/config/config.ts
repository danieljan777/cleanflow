import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65_535);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  API_HOST: z.string().min(1).default("127.0.0.1"),
  API_PORT: port.default(3001),

  POSTGRES_HOST: z.string().min(1).default("127.0.0.1"),
  POSTGRES_PORT: port.default(5432),
  POSTGRES_DB: z.string().min(1),
  // API łączy się WYŁĄCZNIE jako rola aplikacji (tylko DML, bez omijania RLS) –
  // hasło superużytkownika (POSTGRES_PASSWORD) celowo nie jest częścią konfiguracji API.
  DB_APP_USER: z.string().min(1),
  DB_APP_PASSWORD: z.string().min(1),

  VALKEY_HOST: z.string().min(1).default("127.0.0.1"),
  VALKEY_PORT: port.default(6379),
  VALKEY_PASSWORD: z.string().min(1),
});

export type AppConfig = z.infer<typeof schema>;

/** Token wstrzykiwania konfiguracji w NestJS. */
export const APP_CONFIG = Symbol("APP_CONFIG");

export class ConfigError extends Error {
  override name = "ConfigError";
}

/**
 * Waliduje zmienne środowiskowe. Przy błędzie rzuca ConfigError z listą
 * nazw zmiennych – nigdy z ich wartościami (mogą zawierać hasła).
 */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new ConfigError(`Nieprawidłowa konfiguracja środowiska:\n${lines.join("\n")}`);
  }
  return result.data;
}

/**
 * Poza produkcją wczytuje .env z katalogu głównego repozytorium.
 * Zmienne ustawione już w środowisku mają pierwszeństwo.
 */
export function loadDotEnv(): void {
  if (process.env.NODE_ENV === "production") return;
  // src/config/ lub dist/config/ → 4 poziomy w górę = katalog główny repozytorium
  const file = fileURLToPath(new URL("../../../../.env", import.meta.url));
  if (existsSync(file)) process.loadEnvFile(file);
}
