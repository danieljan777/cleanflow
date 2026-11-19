import { expect, test } from "@playwright/test";
import { createAccount, ensureDemoAccount, loginViaApi } from "./support.ts";

/**
 * Krok 10: konto demo. „Wypróbuj konto demo” na /logowanie loguje jednym kliknięciem; konto
 * nie ma banera/blokady 2FA (is_demo); próby zmiany hasła / 2FA / wylogowania wszędzie na
 * koncie demo kończą się czytelnym komunikatem (API: 403 auth.demo_locked).
 */
const formAlert = (page: import("@playwright/test").Page) => page.getByTestId("form-alert");

test.describe("przycisk „Wypróbuj konto demo”", () => {
  test("loguje bez wpisywania danych, bez pytania o 2FA, bez banera obowiązku", async ({
    page,
  }) => {
    await ensureDemoAccount();
    await page.goto("/logowanie");
    await page.getByRole("button", { name: "Wypróbuj konto demo" }).click();
    await expect(page).toHaveURL("/pulpit");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Dzień dobry, Zespół CleanFlow!",
    );
    await expect(page.getByTestId("mfa-banner")).toHaveCount(0);
    await expect(page.getByTestId("mfa-block-screen")).toHaveCount(0);
  });
});

test.describe("konto demo – ustawienia zablokowane w interfejsie", () => {
  test("zmiana hasła na koncie demo → komunikat blokady, formularz bez zmian", async ({ page }) => {
    await ensureDemoAccount();
    await page.goto("/logowanie");
    await page.getByRole("button", { name: "Wypróbuj konto demo" }).click();
    await expect(page).toHaveURL("/pulpit");
    await page.goto("/konto/bezpieczenstwo");

    await page.getByLabel("Obecne hasło").fill("Sprobuj-CleanFlow-2026");
    await page.getByLabel("Nowe hasło").fill("cos-calkiem-innego-999");
    await page.getByRole("button", { name: "Zmień hasło" }).click();
    await expect(formAlert(page)).toContainText("To konto demo");

    // Nadal loguje się dotychczasowym (niezmienionym) hasłem demo.
    await page.context().clearCookies();
    await page.goto("/logowanie");
    await page.getByRole("button", { name: "Wypróbuj konto demo" }).click();
    await expect(page).toHaveURL("/pulpit");
  });

  test("włączenie 2FA na koncie demo → komunikat blokady", async ({ page }) => {
    await ensureDemoAccount();
    await loginViaApi(page, {
      email: "demo@cleanflow.local",
      password: "Sprobuj-CleanFlow-2026",
      userId: "",
      tenantId: "",
      fullName: "",
      tenantName: "",
    });
    await page.goto("/konto/bezpieczenstwo");
    await page.getByRole("button", { name: "Włącz weryfikację dwuetapową" }).click();
    await page.getByLabel("Kod z aplikacji (6 cyfr)").fill("000000");
    await page.getByRole("button", { name: "Potwierdź i włącz" }).click();
    await expect(formAlert(page)).toContainText("To konto demo");
  });

  test("wyloguj wszędzie na koncie demo → komunikat blokady, sesja zostaje aktywna", async ({
    page,
  }) => {
    await ensureDemoAccount();
    await page.goto("/logowanie");
    await page.getByRole("button", { name: "Wypróbuj konto demo" }).click();
    await expect(page).toHaveURL("/pulpit");
    await page.goto("/konto/bezpieczenstwo");
    await page.getByRole("button", { name: "Wyloguj ze wszystkich urządzeń" }).click();
    await page.getByRole("button", { name: "Tak, wyloguj wszędzie" }).click();
    await expect(formAlert(page)).toContainText("To konto demo");
    await page.reload();
    await expect(page).toHaveURL("/konto/bezpieczenstwo");
  });
});

test("regresja: zwykłe konto NIE jest zablokowane na stronie bezpieczeństwa", async ({ page }) => {
  const a = await createAccount("nie-demo-ui");
  await loginViaApi(page, a);
  await page.goto("/konto/bezpieczenstwo");
  await page.getByLabel("Obecne hasło").fill(a.password);
  await page.getByLabel("Nowe hasło").fill("inne-dlugie-haslo-789");
  await page.getByRole("button", { name: "Zmień hasło" }).click();
  await expect(formAlert(page)).toHaveText(
    "Hasło zmienione. Pozostałe urządzenia zostały wylogowane.",
  );
});
