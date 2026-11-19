import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 3: UI katalogu usług. Warstwa API/bazy już przetestowana w
 * packages/db/test/services.test.ts i apps/api/test/services.e2e.test.ts.
 */
test("pusta lista → „Nowa usługa” → formularz → szczegóły usługi", async ({ page }) => {
  const a = await createAccount("svc-empty");
  await loginViaApi(page, a);
  await page.goto("/uslugi");
  await expect(page.getByText("Nie masz jeszcze żadnych usług w katalogu.")).toBeVisible();

  await page.getByRole("link", { name: "Nowa usługa" }).click();
  await expect(page).toHaveURL("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Mycie okien");
  await page.getByLabel("Cena bazowa (zł)").fill("15");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();

  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mycie okien");

  await page.goto("/uslugi");
  await expect(page.getByRole("link", { name: /Mycie okien/ })).toBeVisible();
  await expect(page.getByText("15,00 zł")).toBeVisible();
});

test("jednostka, norma czasowa i checklista zapisywane poprawnie", async ({ page }) => {
  const a = await createAccount("svc-pelna");
  await loginViaApi(page, a);
  await page.goto("/uslugi/nowa");

  await page.getByLabel("Nazwa usługi").fill("Sprzątanie biura");
  await page.getByLabel("Jednostka").selectOption("godzina");
  await page.getByLabel("Cena bazowa (zł)").fill("80");
  await page.getByLabel("Norma czasowa (minuty)").fill("120");
  await page.getByRole("button", { name: "Dodaj czynność" }).click();
  await page.getByRole("button", { name: "Dodaj czynność" }).click();
  const items = page.getByLabel(/Czynność \d/);
  await items.nth(0).fill("Odkurzyć");
  await items.nth(1).fill("Umyć podłogi");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();

  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);
  await page.reload();
  await expect(page.getByLabel("Norma czasowa (minuty)")).toHaveValue("120");
  const itemsAfter = page.getByLabel(/Czynność \d/);
  await expect(itemsAfter.nth(0)).toHaveValue("Odkurzyć");
  await expect(itemsAfter.nth(1)).toHaveValue("Umyć podłogi");
});

test("walidacja: ujemna cena → błąd przy polu, brak wysyłki", async ({ page }) => {
  const a = await createAccount("svc-walidacja");
  await loginViaApi(page, a);
  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("X");
  await page.getByLabel("Cena bazowa (zł)").fill("-5");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page.getByText("Cena musi być liczbą całkowitą")).toBeVisible();
  await expect(page).toHaveURL("/uslugi/nowa");
});

test("edycja usługi: zmiana ceny i usunięcie czynności", async ({ page }) => {
  const a = await createAccount("svc-edycja");
  await loginViaApi(page, a);
  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Mycie okien");
  await page.getByLabel("Cena bazowa (zł)").fill("15");
  await page.getByRole("button", { name: "Dodaj czynność" }).click();
  await page.getByLabel(/Czynność \d/).fill("Umyć od zewnątrz");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);

  await page.getByLabel("Cena bazowa (zł)").fill("20");
  await page.getByRole("button", { name: "Usuń", exact: true }).click();
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByTestId("form-alert")).toContainText("Zmiany zapisane.");

  await page.reload();
  await expect(page.getByLabel("Cena bazowa (zł)")).toHaveValue("20.00");
  await expect(page.getByText("Brak czynności na liście.")).toBeVisible();
});

test("usunięcie usługi: potwierdzenie → wraca do listy, usługa zniknęła", async ({ page }) => {
  const a = await createAccount("svc-usun");
  await loginViaApi(page, a);
  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Do usunięcia");
  await page.getByLabel("Cena bazowa (zł)").fill("10");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Usuń usługę" }).click();
  await page.getByRole("button", { name: "Tak, usuń" }).click();
  await expect(page).toHaveURL("/uslugi");
  await expect(page.getByRole("link", { name: /Do usunięcia/ })).toHaveCount(0);
});

test("nieistniejąca usługa → strona 404", async ({ page }) => {
  const a = await createAccount("svc-404");
  await loginViaApi(page, a);
  const res = await page.goto("/uslugi/00000000-0000-0000-0000-000000000000");
  expect(res?.status()).toBe(404);
});

test("izolacja firm: usługa innej firmy → 404, nie widać jej na liście", async ({ page }) => {
  const a = await createAccount("svc-iso-a");
  const b = await createAccount("svc-iso-b");
  await loginViaApi(page, a);
  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Usługa firmy A");
  await page.getByLabel("Cena bazowa (zł)").fill("10");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);
  const id = /\/uslugi\/([0-9a-f-]+)$/.exec(page.url())?.[1] ?? "";

  await page.context().clearCookies();
  await loginViaApi(page, b);
  const res = await page.goto(`/uslugi/${id}`);
  expect(res?.status()).toBe(404);
  await page.goto("/uslugi");
  await expect(page.getByRole("link", { name: /Usługa firmy A/ })).toHaveCount(0);
});

test("dostępność (axe-core): lista, nowy formularz i szczegóły bez poważnych naruszeń", async ({
  page,
}) => {
  const a = await createAccount("svc-a11y");
  await loginViaApi(page, a);
  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Dostępność");
  await page.getByLabel("Cena bazowa (zł)").fill("10");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);

  for (const url of ["/uslugi", page.url(), "/uslugi/nowa"]) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  }
});
