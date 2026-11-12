import { defineConfig, devices } from "@playwright/test";

/**
 * Testy w prawdziwej przeglądarce na WYDANIU produkcyjnym (next build + next start) –
 * tak, jak zobaczy je użytkownik (CSP bez 'unsafe-eval', statyczne zasoby, fonty).
 * Osobne porty (API 3101, aplikacja 3100) – nie kolidują z `pnpm dev`.
 * Lokalnie: zainstalowany Chrome (bez pobierania przeglądarek); w CI – przeglądarka Playwright.
 */
const WEB_PORT = 3100;
const API_PORT = 3101;
const BASE_URL = `http://127.0.0.1:${String(WEB_PORT)}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: BASE_URL,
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
      command: `pnpm --filter @cleanflow/api build && node apps/api/dist/main.js`,
      cwd: "../..",
      url: `http://127.0.0.1:${String(API_PORT)}/health`,
      env: { API_PORT: String(API_PORT), WEB_ORIGINS: BASE_URL },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `next build && next start --hostname 127.0.0.1 --port ${String(WEB_PORT)}`,
      url: BASE_URL,
      env: { API_URL: `http://127.0.0.1:${String(API_PORT)}`, NEXT_TELEMETRY_DISABLED: "1" },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
