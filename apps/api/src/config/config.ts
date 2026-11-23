import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65_535);

const baseSchema = z.object({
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
  /** Prefiks wszystkich kluczy aplikacji w Valkey – testy używają własnego, by nie mieszać danych. */
  VALKEY_KEY_PREFIX: z
    .string()
    .regex(/^[a-z0-9_:-]+$/i)
    .default("cf:"),

  /** Dozwolone źródła (nagłówek Origin) żądań zmieniających dane – ochrona przed CSRF. */
  WEB_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((s) =>
      s
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url()).min(1)),
  /** Ciasteczko sesji tylko przez HTTPS. Na produkcji wymagane (sprawdzane niżej). */
  SESSION_COOKIE_SECURE: z.stringbool().default(false),

  /** Adres aplikacji w przeglądarce – podstawa linków w e-mailach (np. reset hasła). */
  WEB_APP_URL: z.url().default("http://localhost:3000"),

  /** Poczta wychodząca. Lokalnie Mailpit (bez TLS i logowania), podgląd: http://localhost:8025. */
  SMTP_HOST: z.string().min(1).default("127.0.0.1"),
  SMTP_PORT: port.default(1025),
  /** true = TLS od początku połączenia (port 465). Przy false nodemailer i tak próbuje STARTTLS. */
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(3).default("CleanFlow <no-reply@cleanflow.local>"),

  /**
   * Rejestr podatników VAT Ministerstwa Finansów (dane firmy po NIP, krok 9a). Adres bez
   * końcowego „/”. Po modernizacji z października 2026 produkcja to wykazpodatnikowvat.mf.gov.pl;
   * stary wl-api.mf.gov.pl ma działać tylko do 1.12.2026. Testowy: wykazpodatnikowvat-test.mf.gov.pl.
   */
  MF_VAT_API_URL: z
    .url()
    .default("https://wykazpodatnikowvat.mf.gov.pl/api")
    .transform((u) => u.replace(/\/+$/, "")),
  /** Czas oczekiwania na odpowiedź rejestru (ms); po nim zapytanie kończy się błędem 503. */
  MF_VAT_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
  /**
   * Dzienny budżet zapytań do rejestru MF dla CAŁEJ aplikacji (okno: doba kalendarzowa w Warszawie).
   * MF limituje metodę „search” do 100 zapytań dziennie i może zablokować adres do północy, więc
   * zostawiamy zapas. Cache po NIP i limit na firmę (niżej) chronią ten budżet.
   */
  MF_VAT_DAILY_BUDGET: z.coerce.number().int().min(1).max(100).default(80),
  /** Ile zapytań do rejestru (cache chybione) firma może wykonać na godzinę. */
  REGISTRY_TENANT_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(1_000).default(20),

  /**
   * Geokodowanie adresów obiektów (krok 10a). DOMYŚLNIE WYŁĄCZONE („off”): adresy klientów (także osób
   * prywatnych – dane osobowe) trafiają do zewnętrznej usługi dopiero po świadomym włączeniu, czyli po
   * potwierdzeniu przez GUGiK warunków użycia komercyjnego, limitów i przetwarzania adresów.
   */
  GEOCODER_PROVIDER: z.enum(["off", "gugik-uug"]).default("off"),
  /** Adres usługi UUG (GUGiK) bez końcowego „/”. */
  GEOCODER_URL: z
    .url()
    .default("https://services.gugik.gov.pl/uug")
    .transform((u) => u.replace(/\/+$/, "")),
  GEOCODER_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
  /** Najniższa akceptowana dokładność dopasowania (0,5–1,0). Niżej = „nie ustalono”, nie zgadujemy. */
  GEOCODER_MIN_ACCURACY: z.coerce.number().min(0.5).max(1).default(0.8),
  /** Ile geokodowań obiektów firma może wykonać na godzinę. */
  GEOCODE_TENANT_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(1_000).default(60),

  /**
   * Klucz główny 2FA: 32 losowe bajty w base64 (`openssl rand -base64 32`). Wymagany – bez
   * wartości domyślnej. Utrata klucza = konta z 2FA nie zalogują się (trzymać w sejfie z kopią).
   */
  /** Ile dni właściciel firmy ma na włączenie 2FA (liczone od pierwszego członkostwa 'owner'). */
  MFA_OWNER_GRACE_DAYS: z.coerce.number().int().min(0).max(90).default(14),

  MFA_ENCRYPTION_KEY: z
    .string({ error: "wymagany (openssl rand -base64 32)" })
    .refine((s) => /^[A-Za-z0-9+/]{43}=$/.test(s) && Buffer.from(s, "base64").length === 32, {
      message: "musi mieć dokładnie 32 bajty w base64 (openssl rand -base64 32)",
    }),
});

const schema = baseSchema.superRefine((cfg, ctx) => {
  if (cfg.NODE_ENV === "production" && !cfg.SESSION_COOKIE_SECURE) {
    ctx.addIssue({
      code: "custom",
      path: ["SESSION_COOKIE_SECURE"],
      message: "na produkcji musi być true (ciasteczko sesji tylko przez HTTPS)",
    });
  }
  if (cfg.NODE_ENV === "production" && !cfg.WEB_APP_URL.startsWith("https://")) {
    ctx.addIssue({
      code: "custom",
      path: ["WEB_APP_URL"],
      message: "na produkcji musi zaczynać się od https:// (linki z tokenami w e-mailach)",
    });
  }
  if (Boolean(cfg.SMTP_USER) !== Boolean(cfg.SMTP_PASSWORD)) {
    ctx.addIssue({
      code: "custom",
      path: ["SMTP_USER"],
      message: "SMTP_USER i SMTP_PASSWORD podaje się razem albo wcale",
    });
  }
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
