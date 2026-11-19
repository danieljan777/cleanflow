import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Szkielet aplikacji (krok 8a): ładowanie po polsku, nagłówki bezpieczeństwa, brak żądań
 * do obcych domen i naruszeń CSP, przekazywanie /api, menu na telefonie, dostępność.
 * Od 8b pulpit wymaga logowania – każdy test strony zaczyna od świeżego, zalogowanego konta.
 */
test.beforeEach(async ({ page }, info) => {
  if (info.title.startsWith("[bez sesji]")) return;
  await loginViaApi(page, await createAccount("smoke", { fullName: "Ola Nowak" }));
});

/** Zbiera błędy konsoli (w tym naruszenia CSP), błędy JS i żądania do obcych domen. */
function watch(page: Page) {
  const problems: string[] = [];
  const external: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (!["127.0.0.1:3100", ""].includes(url.host) && url.protocol !== "data:") {
      external.push(r.url());
    }
  });
  return { problems, external };
}

test.describe("pulpit", () => {
  test("ładuje się po polsku, z danymi z API przez /api i bez błędów", async ({ page }) => {
    const w = watch(page);
    const res = await page.goto("/pulpit");
    expect(res?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "pl");
    await expect(page).toHaveTitle("Pulpit · CleanFlow");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dzień dobry, Ola Nowak!");
    await expect(page.getByTestId("api-status")).toHaveAttribute("data-up", "true");
    await expect(page.getByText(/^Dziś jest .+ 20\d\d\.$/)).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(w.problems).toEqual([]);
    expect(w.external, "żądania do obcych domen (np. fonty z Google)").toEqual([]);
  });

  test("fonty z prototypu, serwowane lokalnie", async ({ page }) => {
    await page.goto("/pulpit");
    await page.evaluate(() => document.fonts.ready);
    const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(family).toMatch(/Atkinson/i);
    const loaded = await page.evaluate(() =>
      [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
    );
    expect(loaded.some((f) => /Atkinson/i.test(f))).toBe(true);
  });
});

test.describe("nagłówki bezpieczeństwa", () => {
  test("[bez sesji] CSP z jednorazowym nonce, bez 'unsafe-*', zakaz osadzania; pozostałe nagłówki", async ({
    request,
  }) => {
    const a = await request.get("/logowanie");
    const b = await request.get("/logowanie");
    const csp = a.headers()["content-security-policy"] ?? "";
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("unsafe-inline");
    const nonce = (s: string) => /'nonce-([^']+)'/.exec(s)?.[1];
    expect(nonce(csp)).not.toBe(nonce(b.headers()["content-security-policy"] ?? ""));

    const h = a.headers();
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["permissions-policy"]).toContain("camera=()");
    expect(h["x-powered-by"]).toBeUndefined();
  });

  test("każdy <script> w HTML z serwera ma nonce z nagłówka CSP", async ({ page }) => {
    // Fragmenty JS doładowywane później dodaje już zaufany skrypt – na to pozwala 'strict-dynamic'
    // (brak naruszeń CSP sprawdza test pulpitu). Tu pilnujemy tego, co wysyła serwer.
    const res = await page.request.get("/pulpit");
    expect(res.status()).toBe(200);
    const nonce = /'nonce-([^']+)'/.exec(res.headers()["content-security-policy"] ?? "")?.[1];
    expect(nonce).toBeTruthy();
    const tags = (await res.text()).match(/<script\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain(`nonce="${nonce ?? ""}"`);
  });
});

test.describe("przekazywanie /api do API", () => {
  test("[bez sesji] GET /api/health → 200 z API", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", db: "up", queue: "up" });
  });

  test("[bez sesji] ochrona CSRF z API działa przez przekazanie (POST z obcym Origin → 403)", async ({
    request,
  }) => {
    const res = await request.post("/api/auth/login", {
      headers: { Origin: "https://zla-strona.pl" },
      data: { email: "a@b.pl", password: "x" },
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ code: "auth.invalid_origin" });
  });
});

test("strona 404 po polsku, bez błędów CSP", async ({ page }) => {
  const w = watch(page);
  const res = await page.goto("/nie-ma-takiej-strony");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nie znaleziono strony");
  await expect(page.getByRole("link", { name: "Wróć na pulpit" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Sam kod 404 przeglądarka zgłasza w konsoli – to oczekiwane; każdy inny błąd nie.
  expect(w.problems.filter((p) => !p.includes("status of 404"))).toEqual([]);
});

test.describe("menu", () => {
  test("komputer: menu widoczne, Pulpit oznaczony jako bieżący, ekrany przyszłe – „wkrótce”", async ({
    page,
  }) => {
    await page.goto("/pulpit");
    const nav = page.getByRole("navigation", { name: "Menu główne" });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "Pulpit" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByText("Faktury")).toHaveAttribute("aria-disabled", "true");
    await expect(nav.getByRole("link", { name: /Faktury/ })).toHaveCount(0);
  });

  test("telefon: menu schowane, przycisk je otwiera i zamyka", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/pulpit");
    const nav = page.getByRole("navigation", { name: "Menu główne" });
    await expect(nav).toBeHidden();
    const toggle = page.getByRole("button", { name: "Otwórz menu" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(nav).toBeVisible();
    await expect(page.getByRole("button", { name: "Zamknij menu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.getByRole("button", { name: "Zamknij menu" }).click();
    await expect(nav).toBeHidden();
  });

  test("klawiatura: pierwszy Tab → „Przejdź do treści”", async ({ page }) => {
    await page.goto("/pulpit");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Przejdź do treści" })).toBeFocused();
  });
});

test.describe("dostępność (axe-core, WCAG 2.1 AA)", () => {
  for (const [name, size] of [
    ["komputer", { width: 1280, height: 800 }],
    ["telefon z otwartym menu", { width: 390, height: 844 }],
  ] as const) {
    test(`${name}: brak poważnych naruszeń`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto("/pulpit");
      if (size.width < 768) await page.getByRole("button", { name: "Otwórz menu" }).click();
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = result.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`);
      expect(serious).toEqual([]);
    });
  }
});
