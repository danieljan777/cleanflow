import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
import {
  type Account,
  createAccount,
  enableMfa,
  expireMfaSetup,
  loginViaApi,
  otherDevice,
  resetRateLimits,
  totp,
} from "./support.ts";

/**
 * Strona „Bezpieczeństwo konta” (krok 8c-1): włączanie 2FA z kodem QR, kody zapasowe,
 * wyłączanie, nowe kody, zmiana hasła, wylogowanie wszędzie. Prawdziwe API + jednorazowa baza.
 */
const PAGE = "/konto/bezpieczenstwo";
const formAlert = (page: Page) => page.getByTestId("form-alert");

test.beforeEach(async () => {
  await resetRateLimits();
});

async function open(page: Page, name: string): Promise<Account> {
  const a = await createAccount(name);
  await loginViaApi(page, a);
  await page.goto(PAGE);
  return a;
}

/** Odczyt kodu QR z ekranu – jak aparat telefonu: obraz → niezależny dekoder (jsQR). */
async function readQr(page: Page): Promise<string | null> {
  const pixels = await page.getByTestId("mfa-qr").evaluate(async (svg) => {
    const size = 400;
    const img = new Image();
    // Samodzielny plik SVG wymaga przestrzeni nazw (w HTML jest domyślna).
    const copy = svg.cloneNode(true) as Element;
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(copy.outerHTML)}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("brak canvas 2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, size, size);
    return { size, data: Array.from(ctx.getImageData(0, 0, size, size).data) };
  });
  return jsQR(Uint8ClampedArray.from(pixels.data), pixels.size, pixels.size)?.data ?? null;
}

async function axeSerious(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`);
}

test.describe("włączanie 2FA", () => {
  test("QR = klucz ręczny → kod z aplikacji → kody zapasowe → logowanie wymaga kodu", async ({
    page,
    context,
  }) => {
    const problems: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(m.text());
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const a = await open(page, "wlacz");
    await expect(page.getByTestId("mfa-status")).toHaveText("Wyłączona");
    await page.getByRole("button", { name: "Włącz weryfikację dwuetapową" }).click();

    // ① QR odczytany jak przez telefon – ten sam sekret co klucz do ręcznego wpisania.
    await expect(page.getByRole("img", { name: /Kod QR/ })).toBeVisible();
    const uri = await readQr(page);
    expect(uri, "kod QR nieczytelny").toBeTruthy();
    const url = new URL(uri ?? "");
    expect(url.protocol).toBe("otpauth:");
    expect(url.host).toBe("totp");
    expect(decodeURIComponent(url.pathname)).toBe(`/CleanFlow:${a.email}`);
    expect(url.searchParams.get("issuer")).toBe("CleanFlow");
    const secret = url.searchParams.get("secret") ?? "";
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const shown = (await page.getByTestId("mfa-secret").textContent()) ?? "";
    expect(shown.replace(/\s/g, "")).toBe(secret);
    expect(shown).toMatch(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/);
    await page.getByRole("button", { name: "Kopiuj", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
    expect(await axeSerious(page)).toEqual([]);

    // ② zły kod → komunikat; dobry kod → ③
    await page.getByLabel("Kod z aplikacji (6 cyfr)").fill("000000");
    await page.getByRole("button", { name: "Potwierdź i włącz" }).click();
    await expect(formAlert(page)).toHaveText("Nieprawidłowy lub już użyty kod.");
    await page.getByLabel("Kod z aplikacji (6 cyfr)").fill(totp(secret));
    await page.getByRole("button", { name: "Potwierdź i włącz" }).click();

    // ③ kody zapasowe: 10 sztuk, „Gotowe” dopiero po potwierdzeniu zapisania.
    const codes = page.getByTestId("recovery-codes").getByRole("listitem");
    await expect(codes).toHaveCount(10);
    const list = await codes.allTextContents();
    for (const c of list) expect(c).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const done = page.getByRole("button", { name: "Gotowe" });
    await expect(done).toBeDisabled();
    expect(await axeSerious(page)).toEqual([]);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Pobierz plik .txt" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("cleanflow-kody-zapasowe.txt");
    const file = readFileSync(await download.path(), "utf8");
    expect(file).toContain(a.email);
    for (const c of list) expect(file).toContain(c);

    // Wydruk: nagłówek z kontem (kartka bez nazwy konta po roku nic nie mówi), bez menu.
    const header = page.getByTestId("print-header");
    await expect(header).toBeHidden();
    await page.emulateMedia({ media: "print" });
    await expect(header).toHaveText(
      `CleanFlow – kody zapasowe weryfikacji dwuetapowej dla konta ${a.email}`,
    );
    await expect(page.getByRole("navigation", { name: "Menu główne" })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Zmiana hasła" })).toBeHidden();
    await page.emulateMedia({ media: "screen" });

    await page.getByLabel("Zapisałem kody w bezpiecznym miejscu").check();
    await done.click();
    await expect(page.getByTestId("mfa-status")).toHaveText("Włączona");
    await expect(page.getByTestId("mfa-codes-left")).toHaveText("Zostało 10 kodów zapasowych.");
    // 400 za celowo zły kod przeglądarka zapisuje w konsoli – oczekiwane; nic innego.
    expect(
      problems.filter((p) => !p.includes("status of 400")),
      "błędy konsoli / naruszenia CSP",
    ).toEqual([]);

    // Od teraz logowanie wymaga drugiego etapu.
    await page.getByRole("button", { name: "Wyloguj", exact: true }).click();
    await page.getByLabel("E-mail").fill(a.email);
    await page.getByLabel("Hasło", { exact: true }).fill(a.password);
    await page.getByRole("button", { name: "Zaloguj się" }).click();
    await expect(page.getByRole("heading", { name: "Weryfikacja dwuetapowa" })).toBeVisible();
    await page.getByLabel("Kod").fill(list[0] ?? "");
    await page.getByRole("button", { name: "Potwierdź" }).click();
    await expect(page).toHaveURL("/pulpit");
  });

  test("czas na konfigurację minął → komunikat i „Zacznij od nowa” z nowym kluczem", async ({
    page,
  }) => {
    const a = await open(page, "wygasl");
    await page.getByRole("button", { name: "Włącz weryfikację dwuetapową" }).click();
    const first = await page.getByTestId("mfa-secret").textContent();
    await expireMfaSetup(a.userId);
    await page.getByLabel("Kod z aplikacji (6 cyfr)").fill("123456");
    await page.getByRole("button", { name: "Potwierdź i włącz" }).click();
    await expect(formAlert(page)).toContainText("Czas na zeskanowanie kodu QR minął");
    await page.getByRole("button", { name: "Zacznij od nowa" }).click();
    await expect(page.getByTestId("mfa-secret")).not.toHaveText(first ?? "");
    await expect(page.getByLabel("Kod z aplikacji (6 cyfr)")).toBeVisible();
  });
});

test.describe("2FA włączone", () => {
  test("nowe kody zapasowe: stare przestają działać", async ({ page }) => {
    const a = await createAccount("nowe-kody");
    const { secret, codes: old } = await enableMfa(a);
    await loginViaApi(page, a, old[9]);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Wygeneruj nowe kody zapasowe" }).click();
    await page.getByLabel("Kod z aplikacji (6 cyfr)").fill(totp(secret));
    await page.getByRole("button", { name: "Wygeneruj", exact: true }).click();
    // `allTextContents()` nie czeka na elementy – bez asercji przed odczytem lista, która jeszcze się
    // nie wyrenderowała (wolniejsze CI), dawała pustą tablicę i „Received length: 0”.
    const items = page.getByTestId("recovery-codes").getByRole("listitem");
    await expect(items).toHaveCount(10);
    const fresh = await items.allTextContents();
    expect(fresh).toHaveLength(10);
    expect(fresh.some((c) => old.includes(c))).toBe(false);
    await page.getByLabel("Zapisałem kody w bezpiecznym miejscu").check();
    await page.getByRole("button", { name: "Gotowe" }).click();
    await expect(page.getByTestId("mfa-codes-left")).toHaveText("Zostało 10 kodów zapasowych.");

    // Stary kod zapasowy już nie loguje.
    const ctx = page.context().request;
    const login = await ctx.post("/api/auth/login", {
      headers: { Origin: "http://127.0.0.1:3100" },
      data: { email: a.email, password: a.password },
    });
    expect(await login.json()).toEqual({ mfaRequired: true });
    const verify = await ctx.post("/api/auth/mfa/verify", {
      headers: { Origin: "http://127.0.0.1:3100" },
      data: { code: old[0] },
    });
    expect(verify.ok()).toBe(false);
  });

  test("wyłączenie: złe hasło → błąd przy polu; hasło + kod → wyłączona", async ({ page }) => {
    const a = await createAccount("wylacz");
    const { secret, codes } = await enableMfa(a);
    await loginViaApi(page, a, codes[0]);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Wyłącz weryfikację dwuetapową" }).click();
    const pwd = page.getByLabel("Hasło", { exact: true });
    await pwd.fill("zle-haslo-123");
    await page.getByLabel("Kod z aplikacji lub kod zapasowy").fill(totp(secret));
    await page.getByRole("button", { name: "Wyłącz", exact: true }).click();
    await expect(pwd).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Nieprawidłowe hasło.")).toBeVisible();

    await pwd.fill(a.password);
    await page.getByLabel("Kod z aplikacji lub kod zapasowy").fill(totp(secret, 1));
    await page.getByRole("button", { name: "Wyłącz", exact: true }).click();
    await expect(page.getByTestId("mfa-status")).toHaveText("Wyłączona");
    await expect(formAlert(page)).toHaveText("Weryfikacja dwuetapowa została wyłączona.");
  });

  test("mało kodów zapasowych → ostrzeżenie", async ({ page }) => {
    const a = await createAccount("malo-kodow");
    const { codes } = await enableMfa(a);
    // 7 kodów zużytych na innych urządzeniach + 1 przy logowaniu tutaj = zostają 2.
    for (const code of codes.slice(0, 7)) {
      const dev = await otherDevice(a);
      const r = await dev.post("/api/auth/mfa/verify", { data: { code } });
      expect(r.ok()).toBe(true);
      await dev.dispose();
    }
    await loginViaApi(page, a, codes[7]);
    await page.goto(PAGE);
    await expect(page.getByTestId("mfa-codes-left")).toContainText("Zostały 2 kody zapasowe.");
    await expect(page.getByText("Kodów zapasowych jest mało")).toBeVisible();
  });
});

test.describe("hasło i sesje", () => {
  test("zmiana hasła: inne urządzenie wylogowane, to zostaje zalogowane", async ({ page }) => {
    const a = await open(page, "zmiana");
    const other = await otherDevice(a);
    expect((await other.get("/api/auth/me")).status()).toBe(200);

    await page.getByLabel("Obecne hasło").fill("zle-haslo-123");
    await page.getByLabel("Nowe hasło").fill("nowe-dlugie-haslo-1");
    await page.getByRole("button", { name: "Zmień hasło" }).click();
    await expect(page.getByLabel("Obecne hasło")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Nieprawidłowe hasło.")).toBeVisible();

    await page.getByLabel("Obecne hasło").fill(a.password);
    await page.getByLabel("Nowe hasło").fill("nowe-dlugie-haslo-1");
    await page.getByRole("button", { name: "Zmień hasło" }).click();
    await expect(formAlert(page)).toHaveText(
      "Hasło zmienione. Pozostałe urządzenia zostały wylogowane.",
    );
    await expect(page.getByLabel("Obecne hasło")).toHaveValue("");
    expect((await other.get("/api/auth/me")).status()).toBe(401);
    await page.reload();
    await expect(page).toHaveURL(PAGE);
    await other.dispose();
  });

  test("nowe hasło = obecne → błąd przy polu (walidacja w przeglądarce)", async ({ page }) => {
    const a = await open(page, "to-samo");
    await page.getByLabel("Obecne hasło").fill(a.password);
    await page.getByLabel("Nowe hasło").fill(a.password);
    await page.getByRole("button", { name: "Zmień hasło" }).click();
    await expect(page.getByLabel("Nowe hasło")).toHaveAttribute("aria-invalid", "true");
  });

  test("wyloguj wszędzie: potwierdzenie → oba urządzenia wylogowane", async ({ page }) => {
    const a = await open(page, "wszedzie");
    const other = await otherDevice(a);
    await page.getByRole("button", { name: "Wyloguj ze wszystkich urządzeń" }).click();
    await expect(page.getByRole("button", { name: "Anuluj" })).toBeFocused();
    await page.getByRole("button", { name: "Tak, wyloguj wszędzie" }).click();
    await expect(page).toHaveURL("/logowanie");
    expect((await other.get("/api/auth/me")).status()).toBe(401);
    await page.goto(PAGE);
    await expect(page).toHaveURL(/\/logowanie/);
    await other.dispose();
  });

  test("link „Bezpieczeństwo konta” w pasku; strona bez poważnych naruszeń dostępności", async ({
    page,
  }) => {
    const a = await createAccount("link");
    await loginViaApi(page, a);
    await page.goto("/");
    await page.getByRole("link", { name: "Bezpieczeństwo konta" }).click();
    await expect(page).toHaveURL(PAGE);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bezpieczeństwo konta");
    expect(await axeSerious(page)).toEqual([]);
  });
});
