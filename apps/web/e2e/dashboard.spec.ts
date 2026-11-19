import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 7: UI pulpitu (widok tygodniowy /kalendarz, KPI, alerty).
 * API endpointem `GET /dashboard` jest testowany w apps/api/test/dashboard.e2e.test.ts
 * (14/14). Tutaj sprawdzamy TYLKO interfejs:
 *  - h1, dzisiejsza data,
 *  - karty wskaźników (liczba zleceń dziś, przychód, klientów),
 *  - sekcja alertów (nieobsadzone zlecenia, wygasające dokumenty).
 */
test("pulpit: karty KPI, alerty i daty są renderowane", async ({ page }) => {
  const a = await createAccount("dashboard-ui");
  await loginViaApi(page, a);

  await page.goto("/pulpit");
  await expect(page).toHaveURL("/pulpit");

  // Nagłówek
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Dzień dobry, ${a.fullName}!`);
  await expect(page.getByText(/^Dziś jest .+ 20\d\d\.$/)).toBeVisible();

  // Karty wskaźników
  await expect(page.getByRole("heading", { level: 2, name: "Wskaźniki dnia" })).toBeVisible();
  await expect(page.getByText("Zlecenia dzisiaj")).toBeVisible();
  await expect(page.getByText("Przychód dzisiaj")).toBeVisible();
  await expect(page.getByText("Przychód w tym miesiącu")).toBeVisible();
  await expect(page.getByText("Średnia wartość zlecenia")).toBeVisible();
  await expect(page.getByText("Nowi klienci")).toBeVisible();
  await expect(page.getByText("Wszystkich klientów")).toBeVisible();

  // Sekcja alertów
  await expect(page.getByRole("heading", { level: 2, name: "Alerty" })).toBeVisible();
  await expect(page.getByText("Nieobsadzone zlecenia")).toBeVisible();
  await expect(page.getByText("Wygasające dokumenty")).toBeVisible();
});

test("pulpit: sekcje wymagające uwagi pokażą pusty stan, gdy nie ma alertów", async ({ page }) => {
  const a = await createAccount("dashboard-empty-alerts");
  await loginViaApi(page, a);

  await page.goto("/pulpit");
  // Dziś nie ma zleceń bez pracownika ani wygasających dokumentów – powinno być komunikat
  // o braku danych, a nie błąd renderowania.
  await expect(page.getByText("Wszystkie zlecenia są obsadzone.")).toBeVisible();
  await expect(page.getByText("Wszystkie dokumenty są ważne.")).toBeVisible();
});
