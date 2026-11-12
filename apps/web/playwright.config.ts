import { defineConfig, devices } from "@playwright/test";
import { API_PORT, API_URL, WEB_PORT, WEB_URL } from "./e2e/config.ts";

/**
 * Testy w prawdziwej przeglądarce na WYDANIU produkcyjnym (next build + next start) –
 * tak, jak zobaczy je użytkownik (CSP bez 'unsafe-eval', statyczne zasoby, fonty).
 * API startuje na JEDNORAZOWEJ bazie (e2e/start-api.ts), sprzątanej po zakończeniu.
 * Osobne porty (API 3101, aplikacja 3100) – nie kolidują z `pnpm dev`.
 * Lokalnie: zainstalowany Chrome (bez pobierania przeglądarek); w CI – przeglądarka Playwright.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: WEB_URL,
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chrome",
      use: { ...devices["Desktop Chrome"], ...(process.env.CI ? {} : { channel: "chrome" }) },
    },
  ],
  webServer: [
    {
      command: `pnpm --filter @cleanflow/api build && node apps/web/e2e/start-api.ts`,
      cwd: "../..",
      url: `${API_URL}/health`,
      env: { API_PORT: String(API_PORT) },
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
    },
    {
      command: `next build && next start --hostname 127.0.0.1 --port ${String(WEB_PORT)}`,
      url: `${WEB_URL}/logowanie`,
      env: { API_URL, NEXT_TELEMETRY_DISABLED: "1" },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
