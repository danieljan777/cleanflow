import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 4: UI kartotek pracowników. Warstwa API/bazy już przetestowana w
 * packages/db/test/employees.test.ts i apps/api/test/employees.e2e.test.ts.
 */
test("pusta lista → „Nowy pracownik” → formularz → szczegóły", async ({ page }) => {
  const a = await createAccount("emp-empty");
  await loginViaApi(page, a);
  await page.goto("/pracownicy");
  await expect(page.getByText("Nie masz jeszcze żadnych pracowników.")).toBeVisible();

  await page.getByRole("link", { name: "Nowy pracownik" }).click();
  await expect(page).toHaveURL("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Jan Testowy");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("30");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();

  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Jan Testowy");

  await page.goto("/pracownicy");
  await expect(page.getByRole("link", { name: /Jan Testowy/ })).toBeVisible();
});

test("stawka akordowa, kwalifikacje i języki zapisywane poprawnie", async ({ page }) => {
  const a = await createAccount("emp-pelna");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");

  await page.getByLabel("Imię i nazwisko").fill("Ola Pełna");
  await page.getByRole("radio", { name: "Stawka akordowa" }).check();
  await page.getByLabel(/Stawka akordowa \(zł/).fill("5");
  await page.getByRole("button", { name: "Dodaj kwalifikację" }).click();
  await page.getByLabel(/Kwalifikacja \d/).fill("praca na wysokości");
  await page.getByRole("button", { name: "Dodaj język" }).click();
  await page.getByLabel(/Język \d/).fill("ukraiński");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();

  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);
  await page.reload();
  await expect(page.getByLabel(/Kwalifikacja \d/)).toHaveValue("praca na wysokości");
  await expect(page.getByLabel(/Język \d/)).toHaveValue("ukraiński");
});

test("walidacja: ujemna stawka → błąd przy polu, brak wysyłki", async ({ page }) => {
  const a = await createAccount("emp-walidacja");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("X");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("-5");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page.getByText("Stawka musi być liczbą całkowitą")).toBeVisible();
  await expect(page).toHaveURL("/pracownicy/nowy");
});

test("edycja: dezaktywacja pracownika widoczna na liście", async ({ page }) => {
  const a = await createAccount("emp-edycja");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Do dezaktywacji");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("25");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);

  await page.getByRole("checkbox", { name: "Zatrudniony (aktywny)" }).uncheck();
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByTestId("form-alert")).toContainText("Zmiany zapisane.");

  await page.goto("/pracownicy");
  await expect(page.getByText("(nieaktywny)")).toBeVisible();
});

test("dokumenty: dodanie, edycja i usunięcie z terminem ważności", async ({ page }) => {
  const a = await createAccount("emp-dokumenty");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Z dokumentem");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("25");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Dodaj dokument" }).click();
  await page.getByLabel("Nazwa dokumentu").fill("Badania lekarskie");
  await page.getByLabel("Termin ważności").fill("2027-06-01");
  await page.getByRole("button", { name: "Zapisz dokument" }).click();
  await expect(page.getByText("Badania lekarskie", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edytuj" }).click();
  await page.getByLabel("Nazwa dokumentu").fill("Badania lekarskie (ponowne)");
  await page.getByRole("button", { name: "Zapisz dokument" }).click();
  await expect(page.getByText("Badania lekarskie (ponowne)")).toBeVisible();

  await page.getByRole("button", { name: "Usuń", exact: true }).click();
  await page.getByRole("button", { name: "Usuń", exact: true }).click();
  await expect(page.getByText("Badania lekarskie (ponowne)")).toHaveCount(0);
  await expect(page.getByText("Brak dokumentów.")).toBeVisible();
});

test("dokument z minionym terminem oznaczony ostrzeżeniem", async ({ page }) => {
  const a = await createAccount("emp-przeterminowany");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Przeterminowany");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("25");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Dodaj dokument" }).click();
  await page.getByLabel("Nazwa dokumentu").fill("Szkolenie BHP");
  await page.getByLabel("Termin ważności").fill("2020-01-01");
  await page.getByRole("button", { name: "Zapisz dokument" }).click();
  await expect(page.getByText("termin minął")).toBeVisible();
});

test("usunięcie pracownika: potwierdzenie → wraca do listy, zniknął", async ({ page }) => {
  const a = await createAccount("emp-usun");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Do usunięcia");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("25");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Usuń pracownika" }).click();
  await page.getByRole("button", { name: "Tak, usuń" }).click();
  await expect(page).toHaveURL("/pracownicy");
  await expect(page.getByRole("link", { name: /Do usunięcia/ })).toHaveCount(0);
});

test("nieistniejący pracownik → strona 404", async ({ page }) => {
  const a = await createAccount("emp-404");
  await loginViaApi(page, a);
  const res = await page.goto("/pracownicy/00000000-0000-0000-0000-000000000000");
  expect(res?.status()).toBe(404);
});

test("izolacja firm: pracownik innej firmy → 404, nie widać go na liście", async ({ page }) => {
  const a = await createAccount("emp-iso-a");
  const b = await createAccount("emp-iso-b");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Pracownik firmy A");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("25");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);
  const id = /\/pracownicy\/([0-9a-f-]+)$/.exec(page.url())?.[1] ?? "";

  await page.context().clearCookies();
  await loginViaApi(page, b);
  const res = await page.goto(`/pracownicy/${id}`);
  expect(res?.status()).toBe(404);
  await page.goto("/pracownicy");
  await expect(page.getByRole("link", { name: /Pracownik firmy A/ })).toHaveCount(0);
});

test("dostępność (axe-core): lista, nowy formularz i szczegóły bez poważnych naruszeń", async ({
  page,
}) => {
  const a = await createAccount("emp-a11y");
  await loginViaApi(page, a);
  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Dostępność");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("25");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);

  for (const url of ["/pracownicy", page.url(), "/pracownicy/nowy"]) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  }
});
