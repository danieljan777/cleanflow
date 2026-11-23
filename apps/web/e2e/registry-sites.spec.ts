import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WEB_URL } from "./config.ts";
import { MF_ACTIVE, MF_NIPS, MF_UNREGISTERED } from "./fake-mf.ts";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 9c: „Pobierz adres z rejestru” w formularzu obiektu klienta. Korzysta z NIP-u
 * ZAPISANEGO przy kliencie; API pyta fałszywego MF (e2e/fake-mf.ts). Adres rejestrowy nie musi być
 * miejscem wykonania usługi, więc nic nie jest zapisywane bez zatwierdzenia przez użytkownika.
 */
const FETCH = "Pobierz adres z rejestru";

async function login(page: Page, label: string) {
  await loginViaApi(page, await createAccount(label));
}

async function createClient(page: Page, data: { kind: string; name: string; nip?: string }) {
  const res = await page.request.post("/api/clients", { headers: { Origin: WEB_URL }, data });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function openAddSite(page: Page, clientId: string) {
  await page.goto(`/klienci/${clientId}`);
  await page.getByRole("button", { name: "Dodaj obiekt" }).click();
}

const label = (page: Page) => page.getByLabel("Nazwa obiektu");
const address = (page: Page) => page.getByLabel("Adres", { exact: true });

test("dwa różne adresy: użytkownik wybiera, nazwa „Siedziba”, zapis zwykłym przyciskiem", async ({
  page,
}) => {
  await login(page, "adr-dwa");
  const id = await createClient(page, { kind: "company", name: "Firma A", nip: MF_NIPS.active });
  await openAddSite(page, id);

  await page.getByRole("button", { name: FETCH }).click();
  const box = page.getByTestId("registry-address");
  await expect(box).toBeVisible();
  // Nic nie wstawione samo – są dwa różne adresy, wybór należy do użytkownika.
  await expect(address(page)).toHaveValue("");
  await expect(box.getByRole("button", { name: /^Użyj adresu:/ })).toHaveCount(2);
  await expect(box).toContainText("To adres z rejestru. Jeśli sprzątacie w innym miejscu");

  await box.getByRole("button", { name: `Użyj adresu: ${MF_ACTIVE.workingAddress}` }).click();
  await expect(address(page)).toHaveValue(MF_ACTIVE.workingAddress);
  await expect(label(page)).toHaveValue("Siedziba");
  await expect(box).toContainText("Adres uzupełniony z rejestru.");
  await expect(box.getByRole("button", { name: /^Użyj adresu:/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Zapisz obiekt" }).click();
  await expect(page.getByText(MF_ACTIVE.workingAddress, { exact: true })).toBeVisible();
  await expect(page.getByText("Siedziba", { exact: true })).toBeVisible();
});

test("jeden adres i puste pole: wypełnia adres i nazwę automatycznie", async ({ page }) => {
  await login(page, "adr-jeden");
  const id = await createClient(page, {
    kind: "company",
    name: "Firma B",
    nip: MF_NIPS.unregistered,
  });
  await openAddSite(page, id);

  await page.getByRole("button", { name: FETCH }).click();
  await expect(address(page)).toHaveValue(MF_UNREGISTERED.address);
  await expect(label(page)).toHaveValue("Siedziba");
  await expect(page.getByTestId("registry-address")).toContainText("Adres uzupełniony z rejestru.");
});

test("nie nadpisuje wpisanego adresu ani nazwy bez wyboru użytkownika", async ({ page }) => {
  await login(page, "adr-nadpis");
  const id = await createClient(page, {
    kind: "company",
    name: "Firma C",
    nip: MF_NIPS.unregistered,
  });
  await openAddSite(page, id);
  await label(page).fill("Biuro główne");
  await address(page).fill("Własny adres 1");

  await page.getByRole("button", { name: FETCH }).click();
  const box = page.getByTestId("registry-address");
  await expect(box).toBeVisible();
  // Pole adresu było wypełnione, więc nawet pojedynczy adres z rejestru czeka na wybór.
  await expect(address(page)).toHaveValue("Własny adres 1");
  await expect(label(page)).toHaveValue("Biuro główne");

  await box.getByRole("button", { name: `Użyj adresu: ${MF_UNREGISTERED.address}` }).click();
  await expect(address(page)).toHaveValue(MF_UNREGISTERED.address);
  await expect(label(page)).toHaveValue("Biuro główne"); // nazwa nie była pusta – zostaje
});

test("edycja istniejącego obiektu: adres z rejestru po wyborze, zapis zmienia obiekt", async ({
  page,
}) => {
  await login(page, "adr-edycja");
  const id = await createClient(page, { kind: "company", name: "Firma D", nip: MF_NIPS.active });
  const site = await page.request.post(`/api/clients/${id}/sites`, {
    headers: { Origin: WEB_URL },
    data: { label: "Stary obiekt", address: "ul. Stara 1, Warszawa" },
  });
  expect(site.status(), await site.text()).toBe(201);

  await page.goto(`/klienci/${id}`);
  await page.getByRole("button", { name: "Edytuj" }).click();
  await page.getByRole("button", { name: FETCH }).click();
  await page
    .getByTestId("registry-address")
    .getByRole("button", { name: `Użyj adresu: ${MF_ACTIVE.residenceAddress}` })
    .click();
  await expect(address(page)).toHaveValue(MF_ACTIVE.residenceAddress);
  await expect(label(page)).toHaveValue("Stary obiekt");
  await page.getByRole("button", { name: "Zapisz obiekt" }).click();
  await expect(page.getByText(MF_ACTIVE.residenceAddress, { exact: true })).toBeVisible();
  await expect(page.getByText("ul. Stara 1, Warszawa")).toHaveCount(0);
});

test("bez NIP-u (firma bez NIP-u, osoba prywatna) nie ma przycisku adresu z rejestru", async ({
  page,
}) => {
  await login(page, "adr-bez-nip");
  const noNip = await createClient(page, { kind: "company", name: "Firma bez NIP-u" });
  await openAddSite(page, noNip);
  await expect(address(page)).toBeVisible();
  await expect(page.getByRole("button", { name: FETCH })).toHaveCount(0);

  const person = await createClient(page, { kind: "individual", name: "Osoba Prywatna" });
  await openAddSite(page, person);
  await expect(address(page)).toBeVisible();
  await expect(page.getByRole("button", { name: FETCH })).toHaveCount(0);
});

test.describe("błędy – można wpisać adres ręcznie", () => {
  test("firma spoza rejestru → komunikat; zapis ręczny działa", async ({ page }) => {
    await login(page, "adr-brak");
    const id = await createClient(page, {
      kind: "company",
      name: "Firma E",
      nip: MF_NIPS.unknown,
    });
    await openAddSite(page, id);
    await page.getByRole("button", { name: FETCH }).click();
    await expect(page.getByTestId("registry-error")).toContainText(
      "Nie znaleziono firmy o tym NIP-ie w rejestrze podatników VAT.",
    );

    await label(page).fill("Ręczny");
    await address(page).fill("ul. Ręczna 5, Kraków");
    await page.getByRole("button", { name: "Zapisz obiekt" }).click();
    await expect(page.getByText("ul. Ręczna 5, Kraków", { exact: true })).toBeVisible();
  });

  test("awaria rejestru → komunikat o niedostępności", async ({ page }) => {
    await login(page, "adr-awaria");
    const id = await createClient(page, {
      kind: "company",
      name: "Firma F",
      nip: MF_NIPS.failing,
    });
    await openAddSite(page, id);
    await page.getByRole("button", { name: FETCH }).click();
    await expect(page.getByTestId("registry-error")).toContainText("chwilowo niedostępny");
    await expect(address(page)).toHaveValue("");
  });
});

test("dostępność (axe-core): formularz obiektu z wyborem adresów", async ({ page }) => {
  await login(page, "adr-a11y");
  const id = await createClient(page, { kind: "company", name: "Firma G", nip: MF_NIPS.active });
  await openAddSite(page, id);
  await page.getByRole("button", { name: FETCH }).click();
  await expect(page.getByTestId("registry-address")).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
});
