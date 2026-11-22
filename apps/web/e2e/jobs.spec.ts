import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 5: UI zleceń. Warstwa API/bazy już przetestowana w
 * packages/db/test/jobs.test.ts i apps/api/test/jobs.e2e.test.ts.
 * UI celowo bez wyboru obiektu (siteId) – API to wspiera, UI dociągnie przy module kalendarza.
 */
async function newClient(page: import("@playwright/test").Page, name: string) {
  await page.goto("/klienci/nowy");
  await page.getByLabel("Nazwa / imię i nazwisko").fill(name);
  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
}

test("pusta lista → „Nowe zlecenie” → formularz → szczegóły", async ({ page }) => {
  const a = await createAccount("job-empty");
  await loginViaApi(page, a);
  await page.goto("/zlecenia");
  await expect(page.getByText("Nie masz jeszcze żadnych zleceń.")).toBeVisible();

  await newClient(page, "Jan Testowy");
  await page.goto("/zlecenia");
  await page.getByRole("link", { name: "Nowe zlecenie" }).click();
  await expect(page).toHaveURL("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Jan Testowy" });
  await page.getByLabel("Cena (zł)").fill("150");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();

  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Jan Testowy");

  await page.goto("/zlecenia");
  await expect(page.getByText("Jan Testowy")).toBeVisible();
  await expect(page.getByText("150,00 zł")).toBeVisible();
});

test("usługa wypełnia cenę i checklistę jednym kliknięciem", async ({ page }) => {
  const a = await createAccount("job-usluga");
  await loginViaApi(page, a);
  await newClient(page, "Klient usługowy");

  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Mycie okien");
  await page.getByLabel("Cena bazowa (zł)").fill("80");
  await page.getByRole("button", { name: "Dodaj czynność" }).click();
  await page.getByLabel(/Czynność \d/).fill("Umyć od zewnątrz");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);

  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Klient usługowy" });
  await page.getByLabel(/Usługa/).selectOption({ label: "Mycie okien" });
  await page.getByRole("button", { name: "Zastosuj z usługi" }).click();
  await expect(page.getByLabel("Cena (zł)")).toHaveValue("80.00");
  await expect(page.getByLabel(/Czynność \d/)).toHaveValue("Umyć od zewnątrz");

  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);
});

test("czas trwania: norma z usługi → zapis → zakres godzin na liście → wyczyszczenie", async ({
  page,
}) => {
  const a = await createAccount("job-czas");
  await loginViaApi(page, a);
  await newClient(page, "Klient z czasem");

  await page.goto("/uslugi/nowa");
  await page.getByLabel("Nazwa usługi").fill("Sprzątanie z normą");
  await page.getByLabel("Cena bazowa (zł)").fill("120");
  await page.getByLabel("Norma czasowa (minuty)").fill("90");
  await page.getByRole("button", { name: "Dodaj usługę" }).click();
  await expect(page).toHaveURL(/\/uslugi\/[0-9a-f-]+$/);

  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Klient z czasem" });
  await page.getByLabel(/Usługa/).selectOption({ label: "Sprzątanie z normą" });
  // Wartość wpisana ręcznie przed „Zastosuj z usługi” musi zostać nadpisana normą usługi.
  await page.getByLabel("Czas trwania (min)").fill("30");
  await page.getByRole("button", { name: "Zastosuj z usługi" }).click();
  await expect(page.getByLabel("Czas trwania (min)")).toHaveValue("90");

  await page.getByLabel("Termin").fill("2027-06-01T10:00");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);
  const jobUrl = page.url();

  await page.reload();
  await expect(page.getByLabel("Czas trwania (min)")).toHaveValue("90");

  await page.goto("/zlecenia");
  await expect(page.getByText("10:00–11:30")).toBeVisible();

  await page.goto(jobUrl);
  await page.getByLabel("Czas trwania (min)").fill("");
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByTestId("form-alert")).toContainText("Zmiany zapisane.");
  await page.reload();
  await expect(page.getByLabel("Czas trwania (min)")).toHaveValue("");

  await page.goto("/zlecenia");
  await expect(page.getByText("10:00–11:30")).toHaveCount(0);
  await expect(page.getByText("10:00")).toBeVisible();
});

test("walidacja: czas trwania powyżej doby → błąd przy polu, brak wysyłki", async ({ page }) => {
  const a = await createAccount("job-czas-walid");
  await loginViaApi(page, a);
  await newClient(page, "Klient walidacji czasu");
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Klient walidacji czasu" });
  await page.getByLabel("Cena (zł)").fill("100");
  await page.getByLabel("Czas trwania (min)").fill("1441");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(
    page.getByText("Czas trwania może wynosić najwyżej 1440 minut (doba)."),
  ).toBeVisible();
  await expect(page).toHaveURL("/zlecenia/nowy");
});

test("walidacja: brak wybranego klienta → błąd przy polu, brak wysyłki", async ({ page }) => {
  const a = await createAccount("job-walidacja");
  await loginViaApi(page, a);
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Cena (zł)").fill("100");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page.getByText("Wybierz klienta z listy.")).toBeVisible();
  await expect(page).toHaveURL("/zlecenia/nowy");
});

test("edycja: zmiana statusu i odhaczenie czynności checklisty", async ({ page }) => {
  const a = await createAccount("job-edycja");
  await loginViaApi(page, a);
  await newClient(page, "Do edycji");
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Do edycji" });
  await page.getByLabel("Cena (zł)").fill("100");
  await page.getByRole("button", { name: "Dodaj czynność" }).click();
  await page.getByLabel(/Czynność \d/).fill("Odkurzyć");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  await page.getByLabel("Status").selectOption({ label: "Zaplanowane" });
  await page.getByRole("checkbox", { name: /Wykonano/ }).check();
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByTestId("form-alert")).toContainText("Zmiany zapisane.");

  await page.reload();
  await expect(page.getByLabel("Status")).toHaveValue("zaplanowane");
  await expect(page.getByRole("checkbox", { name: /Wykonano/ })).toBeChecked();

  await page.goto("/zlecenia");
  await expect(page.getByText("Zaplanowane")).toBeVisible();
});

test("usunięcie zlecenia: potwierdzenie → wraca do listy, zniknęło", async ({ page }) => {
  const a = await createAccount("job-usun");
  await loginViaApi(page, a);
  await newClient(page, "Do usunięcia");
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Do usunięcia" });
  await page.getByLabel("Cena (zł)").fill("100");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Usuń zlecenie" }).click();
  await page.getByRole("button", { name: "Tak, usuń" }).click();
  await expect(page).toHaveURL("/zlecenia");
  await expect(page.getByText("Do usunięcia")).toHaveCount(0);
});

test("nieistniejące zlecenie → strona 404", async ({ page }) => {
  const a = await createAccount("job-404");
  await loginViaApi(page, a);
  const res = await page.goto("/zlecenia/00000000-0000-0000-0000-000000000000");
  expect(res?.status()).toBe(404);
});

test("izolacja firm: zlecenie innej firmy → 404, nie widać go na liście", async ({ page }) => {
  const a = await createAccount("job-iso-a");
  const b = await createAccount("job-iso-b");
  await loginViaApi(page, a);
  await newClient(page, "Klient firmy A");
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Klient firmy A" });
  await page.getByLabel("Cena (zł)").fill("100");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);
  const id = /\/zlecenia\/([0-9a-f-]+)$/.exec(page.url())?.[1] ?? "";

  await page.context().clearCookies();
  await loginViaApi(page, b);
  const res = await page.goto(`/zlecenia/${id}`);
  expect(res?.status()).toBe(404);
  await page.goto("/zlecenia");
  await expect(page.getByText("Klient firmy A")).toHaveCount(0);
});

test("dostępność (axe-core): lista, nowy formularz i szczegóły bez poważnych naruszeń", async ({
  page,
}) => {
  const a = await createAccount("job-a11y");
  await loginViaApi(page, a);
  await newClient(page, "Dostępność");
  await page.goto("/zlecenia/nowy");
  await page.getByLabel("Klient").selectOption({ label: "Dostępność" });
  await page.getByLabel("Cena (zł)").fill("100");
  await page.getByRole("button", { name: "Dodaj zlecenie" }).click();
  await expect(page).toHaveURL(/\/zlecenia\/[0-9a-f-]+$/);

  for (const url of ["/zlecenia", page.url(), "/zlecenia/nowy"]) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  }
});
