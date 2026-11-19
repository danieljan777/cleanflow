import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Krok C (design): publiczna strona główna „/" – hero, cechy, „jak to działa", stopka.
 * Ochrona stron i przekierowanie zalogowanych już przetestowane w auth.spec.ts
 * ("ochrona stron"); tu skupiamy się na samej TREŚCI i nawigacji landingu.
 */
test("hero: nagłówek, podtytuł, oba CTA, punkty zaufania", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sprzątanie bez chaosu");
  await expect(page.getByText("CRM dla firm sprzątających")).toBeVisible();
  await expect(page.getByRole("link", { name: "Zacznij za darmo" }).first()).toHaveAttribute(
    "href",
    "/rejestracja",
  );
  await expect(page.getByRole("link", { name: "Mam już konto" })).toHaveAttribute(
    "href",
    "/logowanie",
  );
  await expect(page.getByText("Bezpłatnie w okresie testowym")).toBeVisible();
});

test("4 kafle funkcji odpowiadają zbudowanym modułom", async ({ page }) => {
  await page.goto("/");
  for (const title of [
    "Kartoteka klientów i obiektów",
    "Katalog usług z cennikiem",
    "Kartoteki pracowników",
    "Zlecenia ze statusami i checklistą",
  ]) {
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }
});

test("„Jak to działa” ma 3 kroki i przycisk CTA prowadzi do rejestracji", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Dodaj klientów i usługi z cennikiem")).toBeVisible();
  await expect(page.getByText("Utwórz zlecenie")).toBeVisible();
  await expect(page.getByText("Odhaczaj czynności")).toBeVisible();
  await page.getByRole("link", { name: "Załóż darmowe konto" }).click();
  await expect(page).toHaveURL("/rejestracja");
});

test("nagłówek: „Zaloguj się” i „Załóż konto” prowadzą we właściwe miejsca", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("link", { name: "Zaloguj się" })).toHaveAttribute(
    "href",
    "/logowanie",
  );
  await page.getByRole("banner").getByRole("link", { name: "Załóż konto" }).click();
  await expect(page).toHaveURL("/rejestracja");
});

test("stopka: linki do regulaminu i polityki prywatności działają", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "Regulamin" }).click();
  await expect(page).toHaveURL("/regulamin");
  await page.goBack();
  await page.getByRole("contentinfo").getByRole("link", { name: "Polityka prywatności" }).click();
  await expect(page).toHaveURL("/polityka-prywatnosci");
});

test("zalogowany użytkownik wchodzący na / nie widzi landingu – od razu pulpit", async ({
  page,
}) => {
  const a = await createAccount("landing-zalogowany");
  await loginViaApi(page, a);
  await page.goto("/");
  await expect(page).toHaveURL("/pulpit");
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText("Sprzątanie bez chaosu");
});

test("klawiatura: pierwszy Tab → „Przejdź do treści”", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Przejdź do treści" })).toBeFocused();
});

test("dostępność (axe-core, WCAG 2.1 AA): komputer i telefon bez poważnych naruszeń", async ({
  page,
}) => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/");
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const serious = result.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`);
    expect(serious).toEqual([]);
  }
});
