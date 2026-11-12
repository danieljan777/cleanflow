import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  addMembership,
  createAccount,
  dbQuery,
  enableMfa,
  loginViaApi,
  otherDevice,
  resetRateLimits,
  setOwnerSince,
  totp,
} from "./support.ts";

/**
 * Obowiązek 2FA w interfejsie (krok 8c-2): baner „zostało X dni”, ekran blokady po terminie,
 * wyjątki (firma demo, inne role), podpowiedź o kończących się kodach zapasowych.
 * Termin = pierwsze członkostwo właściciela + 14 dni – przesuwany w bazie (setOwnerSince).
 */
const banner = (page: Page) => page.getByTestId("mfa-banner");
const blockScreen = (page: Page) => page.getByTestId("mfa-block-screen");

test.beforeEach(async () => {
  await resetRateLimits();
});

async function axeSerious(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`);
}

test.describe("baner przypomnienia", () => {
  test("właściciel od 5 dni → „zostało 9 dni”, zwykły kolor, link do konfiguracji", async ({
    page,
  }) => {
    const a = await createAccount("baner");
    await setOwnerSince(a.userId, 5);
    await loginViaApi(page, a);
    await page.goto("/");
    // „Do 21 listopada 2026 …” – data w zdaniu bez dnia tygodnia (nie „Do sobota, …”).
    await expect(banner(page)).toContainText(
      /^Do \d{1,2} [a-ząćęłńóśźż]+ \d{4} włącz .* zostało 9 dni\./,
    );
    await expect(banner(page)).toHaveAttribute("data-urgent", "false");
    expect(await axeSerious(page)).toEqual([]);
    await banner(page).getByRole("link", { name: "Włącz teraz" }).click();
    await expect(page).toHaveURL("/konto/bezpieczenstwo");
    await expect(banner(page)).toBeVisible();
  });

  test("ostatnie dni → „zostały 2 dni”, kolor ostrzegawczy", async ({ page }) => {
    const a = await createAccount("pilne");
    await setOwnerSince(a.userId, 12);
    await loginViaApi(page, a);
    await page.goto("/");
    await expect(banner(page)).toContainText(/zostały 2 dni\./);
    await expect(banner(page)).toHaveAttribute("data-urgent", "true");
    expect(await axeSerious(page)).toEqual([]);
  });

  test("po włączeniu 2FA baner znika", async ({ page }) => {
    const a = await createAccount("po-wlaczeniu");
    await setOwnerSince(a.userId, 5);
    const { codes } = await enableMfa(a);
    await loginViaApi(page, a, codes[0]);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
  });
});

test.describe("blokada po terminie", () => {
  test("każda strona → ekran blokady; API odrzuca resztę; włączenie 2FA odblokowuje bez logowania", async ({
    page,
  }) => {
    const a = await createAccount("blokada", { tenantName: "Lśniący Dom" });
    await setOwnerSince(a.userId, 15);
    await loginViaApi(page, a);

    for (const path of ["/", "/konto/bezpieczenstwo"]) {
      await page.goto(path);
      await expect(blockScreen(page)).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Menu główne" })).toHaveCount(0);
    }
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Aby kontynuować, włącz weryfikację dwuetapową",
    );
    await expect(blockScreen(page)).toContainText("właściciel firmy Lśniący Dom");
    await expect(blockScreen(page)).toContainText(/minął \d{1,2} [a-ząćęłńóśźż]+ \d{4}\./);
    expect(await axeSerious(page)).toEqual([]);

    // Zabezpieczeniem jest API – ekran to tylko instrukcja.
    const api = await page.request.post("/api/auth/switch-tenant", {
      headers: { Origin: "http://127.0.0.1:3100" },
      data: { tenantId: a.tenantId },
    });
    expect(api.status()).toBe(403);
    expect(await api.json()).toEqual({ code: "auth.mfa_setup_required" });

    await page.getByRole("button", { name: "Włącz weryfikację dwuetapową" }).click();
    const secret = ((await page.getByTestId("mfa-secret").textContent()) ?? "").replace(/\s/g, "");
    await page.getByLabel("Kod z aplikacji (6 cyfr)").fill(totp(secret));
    await page.getByRole("button", { name: "Potwierdź i włącz" }).click();
    await expect(page.getByTestId("recovery-codes").getByRole("listitem")).toHaveCount(10);
    await page.getByLabel("Zapisałem kody w bezpiecznym miejscu").check();
    await page.getByRole("button", { name: "Gotowe" }).click();

    // Blokada zdjęta na miejscu – zostajemy na stronie, na którą wchodziliśmy.
    await expect(blockScreen(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bezpieczeństwo konta");
    await expect(page.getByTestId("mfa-status")).toHaveText("Włączona");
    await expect(banner(page)).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Dzień dobry, ${a.fullName}!`);
  });

  test("„Wyloguj” na ekranie blokady → logowanie", async ({ page }) => {
    const a = await createAccount("blokada-wyloguj");
    await setOwnerSince(a.userId, 15);
    await loginViaApi(page, a);
    await page.goto("/");
    await blockScreen(page).getByRole("button", { name: "Wyloguj" }).click();
    await expect(page).toHaveURL("/logowanie");
  });

  test("właściciel po terminie wyłącza 2FA (np. nowy telefon) → od razu ekran blokady", async ({
    page,
  }) => {
    const a = await createAccount("nowy-telefon");
    await setOwnerSince(a.userId, 15);
    const { secret, codes } = await enableMfa(a);
    await loginViaApi(page, a, codes[0]);
    await page.goto("/konto/bezpieczenstwo");
    await page.getByRole("button", { name: "Wyłącz weryfikację dwuetapową" }).click();
    await expect(page.getByText("Jako właściciel firmy musisz mieć włączoną")).toBeVisible();
    await page.getByLabel("Hasło", { exact: true }).fill(a.password);
    await page.getByLabel("Kod z aplikacji lub kod zapasowy").fill(totp(secret));
    await page.getByRole("button", { name: "Wyłącz", exact: true }).click();
    await expect(blockScreen(page)).toBeVisible();
  });
});

test.describe("bez obowiązku", () => {
  test("właściciel wyłącznie firmy demo – nawet po 30 dniach bez banera i blokady", async ({
    page,
  }) => {
    const a = await createAccount("demo");
    await dbQuery("update tenants set is_demo = true where id = $1", [a.tenantId]);
    await setOwnerSince(a.userId, 30);
    await loginViaApi(page, a);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect(blockScreen(page)).toHaveCount(0);
  });

  test("księgowa (bez roli właściciela) – bez banera i blokady", async ({ page }) => {
    const firm = await createAccount("firma-klienta");
    const k = await createAccount("ksiegowa-tylko");
    // Księgowa: jedyne członkostwo w cudzej firmie, z rolą „accountant”.
    await addMembership(k.userId, firm.tenantId, "accountant");
    await dbQuery("delete from memberships where user_id = $1 and tenant_id = $2", [
      k.userId,
      k.tenantId,
    ]);
    await setOwnerSince(k.userId, 30);
    await loginViaApi(page, k);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect(blockScreen(page)).toHaveCount(0);
  });
});

test("pulpit: mało kodów zapasowych → podpowiedź z linkiem", async ({ page }) => {
  const a = await createAccount("pulpit-kody");
  const { codes } = await enableMfa(a);
  for (const code of codes.slice(0, 7)) {
    const dev = await otherDevice(a);
    expect((await dev.post("/api/auth/mfa/verify", { data: { code } })).ok()).toBe(true);
    await dev.dispose();
  }
  await loginViaApi(page, a, codes[7]);
  await page.goto("/");
  await expect(page.getByTestId("low-codes")).toContainText(
    "Zostały Ci 2 kody zapasowe do logowania bez telefonu.",
  );
  await page.getByTestId("low-codes").getByRole("link", { name: "Wygeneruj nowe" }).click();
  await expect(page).toHaveURL("/konto/bezpieczenstwo");
});
