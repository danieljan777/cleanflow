import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WEB_URL } from "./config.ts";
import { UUG_ADDRESSES, UUG_FOUND } from "./fake-uug.ts";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 10b: ustalanie lokalizacji obiektu w UI. API pyta fałszywego UUG (e2e/fake-uug.ts) –
 * nigdy prawdziwego GUGiK. Logika (próg dokładności, parser, wyścig z edycją adresu) jest w testach
 * API; tu sprawdzamy, co widzi i może zrobić użytkownik, oraz że przy wyłączonej funkcji przycisku nie ma.
 */
const LOCATE = /Ustal lokalizację/;
const STATUS = "site-location-status";
const ERROR = "site-location-error";

async function login(page: Page, label: string) {
  await loginViaApi(page, await createAccount(label));
}

/** Klient z obiektami o podanych adresach (przez API); zwraca ID klienta. */
async function clientWithSites(page: Page, sites: { label: string; address: string }[]) {
  const post = (path: string, data: object) =>
    page.request.post(`/api${path}`, { headers: { Origin: WEB_URL }, data });
  const created = await post("/clients", { kind: "company", name: "Klient lokalizacji" });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  for (const site of sites) {
    const res = await post(`/clients/${id}/sites`, site);
    expect(res.status(), await res.text()).toBe(201);
  }
  return id;
}

test("ustala lokalizację: status, dokładność, link do mapy ze współrzędnymi; trwałe po odświeżeniu", async ({
  page,
}) => {
  await login(page, "geo-sukces");
  const id = await clientWithSites(page, [{ label: "Siedziba", address: UUG_ADDRESSES.found }]);
  await page.goto(`/klienci/${id}`);

  await expect(page.getByTestId(STATUS)).toHaveText("Lokalizacja nieustalona.");
  await expect(
    page.getByText("Adres obiektu zostanie wysłany do usługi geokodowania GUGiK."),
  ).toBeVisible();
  // Bez współrzędnych jest tylko wyszukiwanie adresu na mapie.
  const find = page.getByRole("link", { name: /Znajdź na mapie/ });
  await expect(find).toHaveAttribute(
    "href",
    `https://www.openstreetmap.org/search?query=${encodeURIComponent(UUG_ADDRESSES.found)}`,
  );

  await page.getByRole("button", { name: LOCATE }).click();
  await expect(page.getByTestId(STATUS)).toContainText("Lokalizacja ustalona");
  await expect(page.getByTestId(STATUS)).toContainText("dokładność 0,81");

  const show = page.getByRole("link", { name: /Pokaż na mapie/ });
  const lat = UUG_FOUND.latitude.toFixed(6);
  const lng = UUG_FOUND.longitude.toFixed(6);
  await expect(show).toHaveAttribute(
    "href",
    `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`,
  );
  await expect(show).toHaveAttribute("target", "_blank");
  await expect(show).toHaveAttribute("rel", /noopener/);
  await expect(page.getByRole("link", { name: /Znajdź na mapie/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Ustal ponownie/ })).toBeVisible();

  await page.reload();
  await expect(page.getByTestId(STATUS)).toContainText("Lokalizacja ustalona");
  await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toBeVisible();
});

test.describe("nie ustalono – czytelny komunikat, status bez zmian", () => {
  const cases: [string, string, string][] = [
    [
      "nietrafny adres (inna ulica, niska dokładność)",
      UUG_ADDRESSES.inaccurate,
      "Nie udało się pewnie ustalić lokalizacji",
    ],
    ["adres nieznany usłudze", UUG_ADDRESSES.unknown, "Nie udało się pewnie ustalić lokalizacji"],
    [
      "adres niekompletny (bez miejscowości)",
      UUG_ADDRESSES.incomplete,
      "Podaj miejscowość, ulicę i numer",
    ],
    ["awaria usługi geokodowania", UUG_ADDRESSES.failing, "chwilowo niedostępna"],
  ];
  for (const [name, address, text] of cases) {
    test(name, async ({ page }) => {
      await login(page, `geo-${name.slice(0, 8).replace(/\W/g, "")}`);
      const id = await clientWithSites(page, [{ label: "Obiekt", address }]);
      await page.goto(`/klienci/${id}`);
      await page.getByRole("button", { name: LOCATE }).click();
      await expect(page.getByTestId(ERROR)).toContainText(text);
      await expect(page.getByTestId(STATUS)).toHaveText("Lokalizacja nieustalona.");
      await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toHaveCount(0);
    });
  }
});

test("zmiana adresu obiektu zeruje lokalizację w interfejsie", async ({ page }) => {
  await login(page, "geo-reset");
  const id = await clientWithSites(page, [{ label: "Siedziba", address: UUG_ADDRESSES.found }]);
  await page.goto(`/klienci/${id}`);
  await page.getByRole("button", { name: LOCATE }).click();
  await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toBeVisible();

  await page.getByRole("button", { name: "Edytuj" }).click();
  await page.getByLabel("Adres", { exact: true }).fill("ul. Złota 59, Warszawa");
  await page.getByRole("button", { name: "Zapisz obiekt" }).click();

  await expect(page.getByTestId(STATUS)).toHaveText("Lokalizacja nieustalona.");
  await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Znajdź na mapie/ })).toBeVisible();
});

test.describe("funkcja wyłączona (GET /api/features)", () => {
  test("geocoding: false → brak przycisku, informacji o wysyłce i statusu „nieustalona”; link do mapy zostaje", async ({
    page,
  }) => {
    await login(page, "geo-wylaczone");
    const id = await clientWithSites(page, [
      { label: "Ustalony", address: UUG_ADDRESSES.found },
      { label: "Nieustalony", address: UUG_ADDRESSES.inaccurate },
    ]);
    // Najpierw (funkcja włączona) ustalamy lokalizację pierwszego obiektu.
    await page.goto(`/klienci/${id}`);
    await page.getByRole("button", { name: /Ustal lokalizację – Ustalony/ }).click();
    await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toBeVisible();

    await page.route("**/api/features", (route) => route.fulfill({ json: { geocoding: false } }));
    await page.reload();
    await expect(page.getByText("Ustalony", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: LOCATE })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Ustal ponownie/ })).toHaveCount(0);
    await expect(page.getByText("Adres obiektu zostanie wysłany")).toHaveCount(0);
    // Zapisana lokalizacja i link do mapy są widoczne; nieustalony obiekt nie ma statusu, ma tylko wyszukiwanie.
    await expect(page.getByTestId(STATUS)).toHaveCount(1);
    await expect(page.getByTestId(STATUS)).toContainText("Lokalizacja ustalona");
    await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toHaveCount(1);
    await expect(page.getByRole("link", { name: /Znajdź na mapie/ })).toHaveCount(1);
  });

  test("nieudane pobranie flag (500) → bezpieczny domyślny stan „wyłączone”", async ({ page }) => {
    await login(page, "geo-flagi-500");
    const id = await clientWithSites(page, [{ label: "Obiekt", address: UUG_ADDRESSES.found }]);
    await page.route("**/api/features", (route) => route.fulfill({ status: 500, body: "{}" }));
    await page.goto(`/klienci/${id}`);
    await expect(page.getByText("Obiekt", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: LOCATE })).toHaveCount(0);
    await expect(page.getByTestId(STATUS)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Znajdź na mapie/ })).toBeVisible();
  });
});

test("dostępność (axe-core): obiekt z ustaloną lokalizacją i z komunikatem błędu", async ({
  page,
}) => {
  await login(page, "geo-a11y");
  const id = await clientWithSites(page, [
    { label: "Ustalony", address: UUG_ADDRESSES.found },
    { label: "Nietrafny", address: UUG_ADDRESSES.inaccurate },
  ]);
  await page.goto(`/klienci/${id}`);
  await page.getByRole("button", { name: /Ustal lokalizację – Ustalony/ }).click();
  await expect(page.getByRole("link", { name: /Pokaż na mapie/ })).toBeVisible();
  await page.getByRole("button", { name: /Ustal lokalizację – Nietrafny/ }).click();
  await expect(page.getByTestId(ERROR)).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
});
