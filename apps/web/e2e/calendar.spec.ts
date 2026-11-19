import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Krok: kalendarz (Faza 1, MVP) – widok tygodniowy zleceń z "/jobs" (bez zmian w API).
 * Zakres MVP świadomie ograniczony: BEZ wykrywania kolizji (zlecenia nie mają jeszcze pola
 * czasu trwania – tylko moment startu, więc nie da się policzyć nakładania się terminów),
 * BEZ widoku dziennego/miesięcznego i BEZ przeciągania zleceń myszą – to zostaje jako
 * udokumentowany, świadomy dług wobec pełnego zakresu z planu (3.4).
 */
async function newClientAndJob(
  page: import("@playwright/test").Page,
  clientName: string,
  priceZl: string,
) {
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill(clientName);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: clientName });
  await page.getByLabel("Cena (zł)").fill(priceZl);
  return page;
}

test("pusta lista: każdy dzień tygodnia pusty, brak zleceń bez terminu", async ({ page }) => {
  const a = await createAccount("cal-empty");
  await loginViaApi(page, a);
  await page.goto("/kalendarz");
  await expect(page.getByText("Brak zleceń.")).toHaveCount(7);
  await expect(page.getByText("Wszystkie zlecenia mają termin.")).toBeVisible();
});

test("zlecenie z terminem DZIŚ trafia pod dzisiejszą kolumnę", async ({ page }) => {
  const a = await createAccount("cal-dzis");
  await loginViaApi(page, a);
  await newClientAndJob(page, "Klient na dziś", "200");
  // Termin ustawiony na "teraz" przez datetime-local (domyślnie puste pole – ustawiamy JS-em,
  // żeby test nie zależał od strefy czasowej uruchamiającej maszyny vs. przeglądarki).
  await page.locator('input[name="scheduledAt"]').evaluate((el: HTMLInputElement) => {
    const now = new Date();
    now.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    el.value = `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  await page.goto("/kalendarz");
  await expect(page.getByText("Klient na dziś")).toBeVisible();
  await expect(page.getByText("200,00 zł")).toBeVisible();
  await expect(page.getByText("Nieprzypisany")).toBeVisible();
});

test("zlecenie bez terminu trafia do sekcji „Bez terminu”", async ({ page }) => {
  const a = await createAccount("cal-brak-terminu");
  await loginViaApi(page, a);
  await newClientAndJob(page, "Klient bez terminu", "150");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  await page.goto("/kalendarz");
  await expect(page.getByText("Wszystkie zlecenia mają termin.")).toHaveCount(0);
  const section = page.locator("section", { has: page.getByText("Bez terminu") });
  await expect(section.getByText("Klient bez terminu")).toBeVisible();
});

test("przypisany pracownik pokazuje się przy zleceniu w kalendarzu", async ({ page }) => {
  const a = await createAccount("cal-pracownik");
  await loginViaApi(page, a);

  await page.goto("/pracownicy/nowy");
  await page.getByLabel("Imię i nazwisko").fill("Ola Testowa");
  await page.getByLabel(/Stawka godzinowa \(zł/).fill("30");
  await page.getByRole("button", { name: "Dodaj pracownika" }).click();
  await expect(page).toHaveURL(/\/pracownicy\/[0-9a-f-]+$/);

  await newClientAndJob(page, "Klient z pracownikiem", "100");
  await page.getByLabel("Przypisany pracownik").selectOption({ label: "Ola Testowa" });
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  await page.goto("/kalendarz");
  const section = page.locator("section", { has: page.getByText("Bez terminu") });
  await expect(section.getByText("Ola Testowa")).toBeVisible();
});

test("nawigacja: poprzedni/następny tydzień zmienia zakres dat, „Dziś” wraca", async ({ page }) => {
  const a = await createAccount("cal-nawigacja");
  await loginViaApi(page, a);
  await page.goto("/kalendarz");
  const header = page.locator("header p");
  const current = await header.textContent();

  await page.getByRole("link", { name: "Następny tydzień →" }).click();
  await expect(page).toHaveURL(/\/kalendarz\?od=/);
  const next = await header.textContent();
  expect(next).not.toBe(current);

  await page.getByRole("link", { name: "Dziś" }).click();
  await expect(page).toHaveURL("/kalendarz");
  await expect(header).toHaveText(current ?? "");

  await page.getByRole("link", { name: "← Poprzedni tydzień" }).click();
  await expect(page).toHaveURL(/\/kalendarz\?od=/);
  const prev = await header.textContent();
  expect(prev).not.toBe(current);
});

test("zlecenie z nieprawidłowym ?od= w URL nie wywala strony (błędne dane → dzisiejszy tydzień)", async ({
  page,
}) => {
  const a = await createAccount("cal-zly-parametr");
  await loginViaApi(page, a);
  const res = await page.goto("/kalendarz?od=nie-data");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kalendarz");
});

test("kliknięcie karty zlecenia prowadzi do jego szczegółów", async ({ page }) => {
  const a = await createAccount("cal-klik");
  await loginViaApi(page, a);
  await newClientAndJob(page, "Klient klikalny", "300");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/([0-9a-f-]+)$/);
  const id = /\/zlecenia\/([0-9a-f-]+)$/.exec(page.url())?.[1] ?? "";

  await page.goto("/kalendarz");
  await page.getByText("Klient klikalny").click();
  await expect(page).toHaveURL(`/zlecenia/${id}`);
});

test("pozycja „Kalendarz” w menu aktywna, oznaczona jako bieżąca", async ({ page }) => {
  const a = await createAccount("cal-menu");
  await loginViaApi(page, a);
  await page.goto("/kalendarz");
  const nav = page.getByRole("navigation", { name: "Menu główne" });
  await expect(nav.getByRole("link", { name: "Kalendarz" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("izolacja firm: zlecenie innej firmy nie jest widoczne w kalendarzu", async ({ page }) => {
  const a = await createAccount("cal-iso-a");
  const b = await createAccount("cal-iso-b");
  await loginViaApi(page, a);
  await newClientAndJob(page, "Klient firmy A", "100");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  await page.context().clearCookies();
  await loginViaApi(page, b);
  await page.goto("/kalendarz");
  await expect(page.getByText("Klient firmy A")).toHaveCount(0);
});

test("dostępność (axe-core): puste i wypełnione kalendarze bez poważnych naruszeń", async ({
  page,
}) => {
  const a = await createAccount("cal-a11y");
  await loginViaApi(page, a);
  await page.goto("/kalendarz");
  let result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations).toEqual([]);

  await newClientAndJob(page, "Klient a11y", "100");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await page.goto("/kalendarz");
  result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations).toEqual([]);
});
