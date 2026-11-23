import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WEB_URL } from "./config.ts";
import { MF_ACTIVE, MF_NIPS, MF_UNREGISTERED } from "./fake-mf.ts";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 9b: „Uzupełnij z rejestru” w formularzu klienta. API pyta fałszywego MF
 * (e2e/fake-mf.ts) – nigdy prawdziwego. Logika limitów i cache jest w testach API; tu sprawdzamy,
 * co widzi i może zrobić użytkownik, także gdy rejestr zawodzi.
 */
const BUTTON = "Uzupełnij z rejestru";
const NAME = "Nazwa / imię i nazwisko";

async function openNewCompanyForm(page: Page, label: string) {
  const account = await createAccount(label);
  await loginViaApi(page, account);
  await page.goto("/klienci/nowy");
  await page.getByLabel("Firma").check();
}

test("wypełnia nazwę, pokazuje dane z rejestru i pozwala zapisać klienta", async ({ page }) => {
  await openNewCompanyForm(page, "rej-podstawa");
  await page.getByLabel("NIP").fill(MF_NIPS.active);
  await page.getByRole("button", { name: BUTTON }).click();

  const panel = page.getByTestId("registry-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(MF_ACTIVE.name);
  await expect(panel).toContainText("Czynny podatnik VAT");
  await expect(panel).toContainText(MF_ACTIVE.regon);
  await expect(panel).toContainText(MF_ACTIVE.krs);
  await expect(panel).toContainText(MF_ACTIVE.residenceAddress);
  await expect(panel).toContainText(MF_ACTIVE.workingAddress);
  await expect(panel).toContainText("Dane pobrano:");
  // PESEL i rachunki z odpowiedzi rejestru nie dochodzą do interfejsu.
  await expect(panel).not.toContainText("44051401359");
  await expect(panel).not.toContainText("61109010140000071219812874");
  await expect(panel).not.toContainText("Czynny podatnik VAT – sprawdź");

  // Pole nazwy było puste – wypełnione automatycznie, więc nie ma przycisku zamiany.
  await expect(page.getByLabel(NAME)).toHaveValue(MF_ACTIVE.name);
  await expect(panel).toContainText("Nazwa została uzupełniona z rejestru.");
  await expect(panel.getByRole("button", { name: "Użyj nazwy z rejestru" })).toHaveCount(0);

  await page.getByRole("button", { name: "Dodaj klienta" }).click();
  await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
  await expect(page.getByLabel(NAME)).toHaveValue(MF_ACTIVE.name);
  await expect(page.getByLabel("NIP")).toHaveValue(MF_NIPS.active);
});

test("nie nadpisuje wpisanej nazwy; „Użyj nazwy z rejestru” ją podmienia", async ({ page }) => {
  await openNewCompanyForm(page, "rej-nazwa");
  await page.getByLabel(NAME).fill("Moja własna nazwa");
  await page.getByLabel("NIP").fill(MF_NIPS.active);
  await page.getByRole("button", { name: BUTTON }).click();

  const panel = page.getByTestId("registry-panel");
  await expect(panel).toBeVisible();
  await expect(page.getByLabel(NAME)).toHaveValue("Moja własna nazwa");

  await panel.getByRole("button", { name: "Użyj nazwy z rejestru" }).click();
  await expect(page.getByLabel(NAME)).toHaveValue(MF_ACTIVE.name);
  await expect(panel.getByRole("button", { name: "Użyj nazwy z rejestru" })).toHaveCount(0);
});

test("status inny niż „Czynny”: ostrzeżenie; identyczne adresy pokazane raz", async ({ page }) => {
  await openNewCompanyForm(page, "rej-status");
  await page.getByLabel("NIP").fill(MF_NIPS.unregistered);
  await page.getByRole("button", { name: BUTTON }).click();

  const panel = page.getByTestId("registry-panel");
  await expect(panel).toContainText("Niezarejestrowany jako podatnik VAT");
  await expect(panel).toContainText("nie jest czynnym podatnikiem VAT");
  await expect(panel).toContainText(MF_UNREGISTERED.name);
  await expect(panel.getByText(MF_UNREGISTERED.address, { exact: true })).toHaveCount(1);
});

test("zmiana NIP-u po wyszukaniu usuwa panel ze starymi danymi", async ({ page }) => {
  await openNewCompanyForm(page, "rej-reset");
  await page.getByLabel("NIP").fill(MF_NIPS.active);
  await page.getByRole("button", { name: BUTTON }).click();
  await expect(page.getByTestId("registry-panel")).toBeVisible();

  await page.getByLabel("NIP").fill(MF_NIPS.unregistered);
  await expect(page.getByTestId("registry-panel")).toHaveCount(0);
});

test("spóźniona odpowiedź dla starego NIP-u nie uzupełnia nazwy ani nie pokazuje panelu", async ({
  page,
}) => {
  await openNewCompanyForm(page, "rej-spozniona");
  // Odpowiedź API celowo opóźniona – użytkownik zdąży zmienić NIP, zanim ona przyjdzie.
  await page.route("**/api/registry/nip/*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.getByLabel("NIP").fill(MF_NIPS.active);
  const response = page.waitForResponse("**/api/registry/nip/*");
  await page.getByRole("button", { name: BUTTON }).click();
  await page.getByLabel("NIP").fill(MF_NIPS.unregistered);
  await response;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 150)));

  await expect(page.getByTestId("registry-panel")).toHaveCount(0);
  await expect(page.getByLabel(NAME)).toHaveValue("");
});

test.describe("błędy – formularz zostaje użyteczny, dane można wpisać ręcznie", () => {
  test("pusty i niepoprawny NIP: komunikat przy polu, bez zapytania do API", async ({ page }) => {
    await openNewCompanyForm(page, "rej-walidacja");
    const registryCalls: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/registry/")) registryCalls.push(r.url());
    });

    await page.getByRole("button", { name: BUTTON }).click();
    await expect(page.getByTestId("registry-error")).toHaveText(
      "Wpisz NIP, żeby pobrać dane z rejestru.",
    );

    await page.getByLabel("NIP").fill("1234567890");
    await page.getByRole("button", { name: BUTTON }).click();
    await expect(page.getByTestId("registry-error")).toHaveText(
      "Nieprawidłowy NIP – sprawdź cyfry.",
    );
    expect(registryCalls).toEqual([]);
  });

  test("firma spoza rejestru → komunikat; dalej można zapisać klienta ręcznie", async ({
    page,
  }) => {
    await openNewCompanyForm(page, "rej-brak");
    await page.getByLabel("NIP").fill(MF_NIPS.unknown);
    await page.getByRole("button", { name: BUTTON }).click();
    await expect(page.getByTestId("registry-error")).toContainText(
      "Nie znaleziono firmy o tym NIP-ie w rejestrze podatników VAT.",
    );
    await expect(page.getByTestId("registry-panel")).toHaveCount(0);

    await page.getByLabel(NAME).fill("Firma wpisana ręcznie");
    await page.getByRole("button", { name: "Dodaj klienta" }).click();
    await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
    await expect(page.getByLabel(NAME)).toHaveValue("Firma wpisana ręcznie");
  });

  test("awaria rejestru → komunikat o niedostępności; formularz działa", async ({ page }) => {
    await openNewCompanyForm(page, "rej-awaria");
    await page.getByLabel("NIP").fill(MF_NIPS.failing);
    await page.getByRole("button", { name: BUTTON }).click();
    await expect(page.getByTestId("registry-error")).toContainText("chwilowo niedostępny");

    await page.getByLabel(NAME).fill("Mimo awarii");
    await page.getByRole("button", { name: "Dodaj klienta" }).click();
    await expect(page).toHaveURL(/\/klienci\/[0-9a-f-]+$/);
  });
});

test("osoba prywatna nie ma przycisku; po przełączeniu na firmę – ma", async ({ page }) => {
  const account = await createAccount("rej-rodzaj");
  await loginViaApi(page, account);
  await page.goto("/klienci/nowy");
  await expect(page.getByRole("button", { name: BUTTON })).toHaveCount(0);
  await page.getByLabel("Firma").check();
  await expect(page.getByRole("button", { name: BUTTON })).toBeVisible();
  await page.getByLabel("Osoba prywatna").check();
  await expect(page.getByRole("button", { name: BUTTON })).toHaveCount(0);
});

test("edycja klienta firmowego: przycisk działa, nazwa nie jest nadpisywana bez zgody", async ({
  page,
}) => {
  const account = await createAccount("rej-edycja");
  await loginViaApi(page, account);
  const created = await page.request.post("/api/clients", {
    headers: { Origin: WEB_URL },
    data: { kind: "company", name: "Stara nazwa", nip: MF_NIPS.active },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as { id: string };

  await page.goto(`/klienci/${id}`);
  await page.getByRole("button", { name: BUTTON }).click();
  const panel = page.getByTestId("registry-panel");
  await expect(panel).toContainText(MF_ACTIVE.name);
  await expect(page.getByLabel(NAME)).toHaveValue("Stara nazwa");

  await panel.getByRole("button", { name: "Użyj nazwy z rejestru" }).click();
  await page.getByRole("button", { name: "Zapisz", exact: true }).first().click();
  await expect(page.getByTestId("form-alert")).toContainText("Zmiany zapisane.");
  await page.reload();
  await expect(page.getByLabel(NAME)).toHaveValue(MF_ACTIVE.name);
});

test("dostępność (axe-core): formularz z panelem danych i z komunikatem błędu", async ({
  page,
}) => {
  await openNewCompanyForm(page, "rej-a11y");
  await page.getByLabel("NIP").fill(MF_NIPS.active);
  await page.getByRole("button", { name: BUTTON }).click();
  await expect(page.getByTestId("registry-panel")).toBeVisible();
  let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);

  await page.getByLabel("NIP").fill(MF_NIPS.unknown);
  await page.getByRole("button", { name: BUTTON }).click();
  await expect(page.getByTestId("registry-error")).toBeVisible();
  results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
});
