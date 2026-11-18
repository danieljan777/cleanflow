import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 2: UI modułu CRM (klienci + obiekty). Krok 1 (schemat + API) już przetestowany
 * w packages/db i apps/api – tu sprawdzamy TYLKO interfejs (formularze, nawigację, błędy).
 */
test("pusta lista → „Nowy klient” → formularz → szczegóły klienta", async ({ page }) => {
  const a = await createAccount("crm-empty");
  await loginViaApi(page, a);
  await page.goto("/klienci");
  await expect(page.getByText("Nie masz jeszcze żadnych klientów.")).toBeVisible();

  await page.getByRole("link", { name: "Nowy klient" }).click();
  await expect(page).toHaveURL("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill("Jan Testowy");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();

  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Jan Testowy");

  await page.goto("/klienci");
  await expect(page.getByRole("link", { name: /Jan Testowy/ })).toBeVisible();
});

test("klient firmowy: pole NIP widoczne tylko dla firmy, walidacja sumy kontrolnej", async ({
  page,
}) => {
  const a = await createAccount("crm-firma");
  await loginViaApi(page, a);
  await page.goto("/klienci/nowy");

  await expect(page.getByLabel("NIP")).toHaveCount(0);
  await page.getByRole("radio", { name: "Firma" }).check();
  await page.getByLabel("Nazwa / imię i nazwisko").fill("ACME sp. z o.o.");
  await page.getByLabel("NIP").fill("1234567890");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page.getByText("Nieprawidłowy NIP")).toBeVisible();

  await page.getByLabel("NIP").fill("123-456-32-18");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
});

test("edycja klienta: zmiana nazwy zapisana i widoczna po odświeżeniu", async ({ page }) => {
  const a = await createAccount("crm-edycja");
  await loginViaApi(page, a);
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill("Przed zmianą");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);

  await page.getByLabel("Nazwa / imię i nazwisko").fill("Po zmianie");
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByTestId("form-alert")).toContainText("Zmiany zapisane.");

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Po zmianie");
});

test("obiekty: dodanie, edycja i usunięcie", async ({ page }) => {
  const a = await createAccount("crm-obiekty");
  await loginViaApi(page, a);
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill("Z obiektem");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Dodaj obiekt" }).click();
  await page.getByLabel("Nazwa obiektu").fill("Biuro");
  await page.getByLabel("Adres").fill("ul. Kwiatowa 5");
  await page.getByRole("button", { name: "Zapisz obiekt" }).click();
  await expect(page.getByText("Biuro", { exact: true })).toBeVisible();
  await expect(page.getByText("ul. Kwiatowa 5")).toBeVisible();

  await page.getByRole("button", { name: "Edytuj" }).click();
  await page.getByLabel("Nazwa obiektu").fill("Nowe biuro");
  await page.getByRole("button", { name: "Zapisz obiekt" }).click();
  await expect(page.getByText("Nowe biuro")).toBeVisible();
  await expect(page.getByText("Biuro", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Usuń", exact: true }).click();
  await page.getByRole("button", { name: "Usuń", exact: true }).click();
  await expect(page.getByText("Nowe biuro")).toHaveCount(0);
  await expect(page.getByText("Brak obiektów.")).toBeVisible();
});

test("usunięcie klienta: potwierdzenie → wraca do listy, klient zniknął", async ({ page }) => {
  const a = await createAccount("crm-usun");
  await loginViaApi(page, a);
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill("Do usunięcia");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Usuń klienta" }).click();
  await page.getByRole("button", { name: "Tak, usuń" }).click();
  await expect(page).toHaveURL("/klienci");
  await expect(page.getByRole("link", { name: /Do usunięcia/ })).toHaveCount(0);
});

test("nieistniejący klient → strona 404", async ({ page }) => {
  const a = await createAccount("crm-404");
  await loginViaApi(page, a);
  const res = await page.goto("/klienci/00000000-0000-0000-0000-000000000000");
  expect(res?.status()).toBe(404);
});

test("izolacja firm: klient innej firmy → 404, nie widać go na liście", async ({ page }) => {
  const a = await createAccount("crm-iso-a");
  const b = await createAccount("crm-iso-b");
  await loginViaApi(page, a);
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill("Klient firmy A");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
  const id = /\/klienci\/([0-9a-f-]+)$/.exec(page.url())?.[1] ?? "";

  await page.context().clearCookies();
  await loginViaApi(page, b);
  const res = await page.goto(`/klienci/${id}`);
  expect(res?.status()).toBe(404);
  await page.goto("/klienci");
  await expect(page.getByRole("link", { name: /Klient firmy A/ })).toHaveCount(0);
});

test("dostępność (axe-core): lista i szczegóły klienta bez poważnych naruszeń", async ({
  page,
}) => {
  const a = await createAccount("crm-a11y");
  await loginViaApi(page, a);
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill("Dostępność");
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);

  for (const url of ["/klienci", page.url(), "/klienci/nowy"]) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  }
});
