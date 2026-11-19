import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  addMembership,
  createAccount,
  dbQuery,
  email,
  enableMfa,
  loginViaApi,
  PASSWORD,
  resetRateLimits,
  totp,
  waitForMailText,
} from "./support.ts";

/**
 * Ekrany konta (krok 8b) na prawdziwym API, jednorazowej bazie i Mailpicie:
 * ochrona stron, logowanie (z 2FA), rejestracja ze zgodami, reset hasła, wylogowanie,
 * przełączanie firm, dostępność.
 */
test.beforeEach(async () => {
  await resetRateLimits();
});

async function fillLogin(page: Page, login: string, password: string) {
  await page.getByLabel("E-mail").fill(login);
  await page.getByLabel("Hasło", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
}

/** Komunikat formularza (Next.js ma też własny, ukryty role="alert" do ogłaszania stron). */
const formAlert = (page: Page) => page.getByTestId("form-alert");

async function axeSerious(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`);
}

test.describe("ochrona stron", () => {
  test("bez sesji: strona aplikacji → logowanie z powrotem na tę stronę", async ({ page }) => {
    await page.goto("/zlecenia?id=7");
    await expect(page).toHaveURL("/logowanie?dalej=%2Fzlecenia%3Fid%3D7");
    await expect(formAlert(page)).toHaveText("Zaloguj się, aby kontynuować.");
  });

  test("bez sesji: pulpit → /logowanie z powrotem na /pulpit", async ({ page }) => {
    await page.goto("/pulpit");
    await expect(page).toHaveURL("/logowanie?dalej=%2Fpulpit");
  });

  test("bez sesji: / pokazuje publiczny landing (nie przekierowuje)", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Sprzątanie bez chaosu");
  });

  test("z sesją: / przekierowuje od razu na /pulpit", async ({ page }) => {
    const a = await createAccount("sesja-root");
    await loginViaApi(page, a);
    await page.goto("/");
    await expect(page).toHaveURL("/pulpit");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Dzień dobry, ${a.fullName}!`);
  });

  test("fałszywe ciasteczko sesji → API je odrzuca → logowanie", async ({ page, context }) => {
    await context.addCookies([
      { name: "cf_session", value: "x".repeat(43), domain: "127.0.0.1", path: "/" },
    ]);
    await page.goto("/pulpit");
    await expect(page).toHaveURL("/logowanie?dalej=%2Fpulpit");
  });

  test("po zalogowaniu wraca na stronę z ?dalej=", async ({ page }) => {
    const a = await createAccount("dalej");
    await page.goto("/logowanie?dalej=%2Fpulpit%3Fz%3D1");
    await fillLogin(page, a.email, a.password);
    await expect(page).toHaveURL("/pulpit?z=1");
  });

  for (const evil of ["https://zla-strona.pl", "//zla-strona.pl", "/\\zla-strona.pl"]) {
    test(`?dalej=${evil} → pulpit, nie obca strona`, async ({ page }) => {
      const a = await createAccount("evil");
      await page.goto(`/logowanie?dalej=${encodeURIComponent(evil)}`);
      await fillLogin(page, a.email, a.password);
      await expect(page).toHaveURL("/pulpit");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `Dzień dobry, ${a.fullName}!`,
      );
    });
  }
});

test.describe("logowanie", () => {
  test("złe hasło → komunikat po polsku, pole hasła wyczyszczone i aktywne", async ({ page }) => {
    const a = await createAccount("zle");
    await page.goto("/logowanie");
    await fillLogin(page, a.email, "zle-haslo-123");
    await expect(formAlert(page)).toHaveText("Nieprawidłowy e-mail lub hasło.");
    await expect(formAlert(page)).toHaveAttribute("role", "alert");
    const pwd = page.getByLabel("Hasło", { exact: true });
    await expect(pwd).toHaveValue("");
    await expect(pwd).toBeFocused();
  });

  test("puste pola → błędy przy polach (walidacja w przeglądarce, bez żądania do API)", async ({
    page,
  }) => {
    let calls = 0;
    page.on("request", (r) => {
      if (r.url().includes("/api/auth/login")) calls++;
    });
    await page.goto("/logowanie");
    await page.getByRole("button", { name: "Zaloguj się" }).click();
    const mail = page.getByLabel("E-mail");
    await expect(mail).toHaveAttribute("aria-invalid", "true");
    await expect(mail).toBeFocused();
    await expect(page.getByText("Podaj adres e-mail.")).toBeVisible();
    expect(calls).toBe(0);
  });

  test("tylko klawiatura: Tab → e-mail → hasło → Enter", async ({ page }) => {
    const a = await createAccount("klawiatura");
    await page.goto("/logowanie");
    await page.getByLabel("E-mail").focus();
    await page.keyboard.type(a.email);
    await page.keyboard.press("Tab");
    await page.keyboard.type(a.password);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/pulpit");
  });

  test("pola mają autocomplete dla menedżerów haseł", async ({ page }) => {
    await page.goto("/logowanie");
    await expect(page.getByLabel("E-mail")).toHaveAttribute("autocomplete", "email");
    await expect(page.getByLabel("Hasło", { exact: true })).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
  });

  test("„Pokaż hasło” przełącza widoczność", async ({ page }) => {
    await page.goto("/logowanie");
    const pwd = page.getByLabel("Hasło", { exact: true });
    await expect(pwd).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Pokaż hasło" }).click();
    await expect(pwd).toHaveAttribute("type", "text");
  });

  test("429 → komunikat z czasem oczekiwania", async ({ page }) => {
    const a = await createAccount("limit");
    await page.goto("/logowanie");
    for (let i = 0; i < 5; i++) {
      const r = await page.request.post("/api/auth/login", {
        headers: { Origin: "http://127.0.0.1:3100" },
        data: { email: a.email, password: "zle-haslo-123" },
      });
      expect(r.status()).toBe(401);
    }
    await fillLogin(page, a.email, a.password);
    await expect(formAlert(page)).toHaveText(
      /^Zbyt wiele prób\. Spróbuj ponownie za 1[45] minut\.$/,
    );
  });
});

test.describe("logowanie z 2FA", () => {
  test("hasło → kod z aplikacji → pulpit", async ({ page }) => {
    const a = await createAccount("mfa-ok");
    const { secret } = await enableMfa(a);
    await page.goto("/logowanie");
    await fillLogin(page, a.email, a.password);
    await expect(page.getByRole("heading", { name: "Weryfikacja dwuetapowa" })).toBeVisible();
    const code = page.getByLabel("Kod");
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute("autocomplete", "one-time-code");
    await code.fill(totp(secret));
    await page.getByRole("button", { name: "Potwierdź" }).click();
    await expect(page).toHaveURL("/pulpit");
  });

  test("kod zapasowy działa", async ({ page }) => {
    const a = await createAccount("mfa-zapas");
    const { codes } = await enableMfa(a);
    await page.goto("/logowanie");
    await fillLogin(page, a.email, a.password);
    await page.getByLabel("Kod").fill(codes[0] ?? "");
    await page.getByRole("button", { name: "Potwierdź" }).click();
    await expect(page).toHaveURL("/pulpit");
  });

  test("zły kod → komunikat, dalej ekran kodu; bez kodu nie ma sesji", async ({ page }) => {
    const a = await createAccount("mfa-zly");
    await enableMfa(a);
    await page.goto("/logowanie");
    await fillLogin(page, a.email, a.password);
    await page.getByLabel("Kod").fill("000000");
    await page.getByRole("button", { name: "Potwierdź" }).click();
    await expect(formAlert(page)).toHaveText("Nieprawidłowy lub już użyty kod.");
    await page.goto("/pulpit");
    await expect(page).toHaveURL("/logowanie?dalej=%2Fpulpit");
  });
});

test.describe("rejestracja", () => {
  test("błędy pól po polsku: krótkie hasło, zły NIP, brak zgody", async ({ page }) => {
    await page.goto("/rejestracja");
    await page.getByLabel("Nazwa firmy").fill("Lśniący Dom");
    await page.getByLabel("NIP").fill("123-456-78-90");
    await page.getByLabel("Imię i nazwisko").fill("Ola Nowak");
    await page.getByLabel("E-mail").fill(email("rej-bledy"));
    await page.getByLabel("Hasło", { exact: true }).fill("krotkie");
    await expect(page.getByText("7 znaków z co najmniej 12.")).toBeVisible();
    await page.getByRole("button", { name: "Załóż konto" }).click();
    await expect(page.getByLabel("NIP")).toBeFocused();
    await expect(page.getByLabel("NIP")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Hasło musi mieć co najmniej 12 znaków.")).toBeVisible();
    await expect(
      page.getByText("Aby założyć konto, zaakceptuj regulamin i politykę prywatności."),
    ).toBeVisible();
    expect(await axeSerious(page)).toEqual([]);
  });

  test("sukces → pulpit z nazwą firmy; zgody zapisane w bazie", async ({ page }) => {
    const mail = email("rej-ok");
    await page.goto("/rejestracja");
    await page.getByLabel("Nazwa firmy").fill("Lśniący Dom");
    await page.getByLabel("Imię i nazwisko").fill("Ola Nowak");
    await page.getByLabel("E-mail").fill(mail);
    await page.getByLabel("Hasło", { exact: true }).fill(PASSWORD);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Załóż konto" }).click();
    await expect(page).toHaveURL("/pulpit");
    await expect(page.getByTestId("session-tenant")).toHaveText("Lśniący Dom");
    const rows = await dbQuery<{ document: string }>(
      `select t.document from auth.terms_acceptances t join users u on u.id = t.user_id
       where u.email = $1 order by 1`,
      [mail],
    );
    expect(rows.map((r) => r.document)).toEqual(["privacy", "terms"]);
  });

  test("zajęty e-mail → komunikat po polsku", async ({ page }) => {
    const a = await createAccount("zajety");
    await page.goto("/rejestracja");
    await page.getByLabel("Nazwa firmy").fill("Inna firma");
    await page.getByLabel("Imię i nazwisko").fill("Jan Kowalski");
    await page.getByLabel("E-mail").fill(a.email);
    await page.getByLabel("Hasło", { exact: true }).fill(PASSWORD);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Załóż konto" }).click();
    await expect(formAlert(page)).toContainText("Konto z tym adresem e-mail już istnieje.");
  });

  test("linki do regulaminu i polityki prywatności prowadzą do wersji roboczych", async ({
    page,
  }) => {
    for (const [path, title] of [
      ["/regulamin", "Regulamin"],
      ["/polityka-prywatnosci", "Polityka prywatności"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.getByRole("note")).toContainText("Wersja robocza 2026-11-12-robocza");
    }
  });
});

test.describe("reset hasła", () => {
  test("mail → link → token znika z adresu i historii → nowe hasło działa → link jednorazowy", async ({
    page,
  }) => {
    const a = await createAccount("reset");
    await page.goto("/nie-pamietam-hasla");
    await page.getByLabel("E-mail").fill(a.email);
    await page.getByRole("button", { name: "Wyślij link" }).click();
    await expect(formAlert(page)).toContainText("Jeśli konto z tym adresem istnieje");

    const text = await waitForMailText(a.email);
    const link = /http:\/\/127\.0\.0\.1:3100\/ustaw-haslo#token=[A-Za-z0-9_-]{43}/.exec(text)?.[0];
    expect(link, text).toBeTruthy();

    await page.goto(link ?? "");
    await expect(page.getByLabel("Nowe hasło")).toBeVisible();
    expect(page.url()).toBe("http://127.0.0.1:3100/ustaw-haslo");
    expect(await page.evaluate(() => window.location.hash)).toBe("");

    await page.getByLabel("Nowe hasło").fill("zupelnie-nowe-haslo-1");
    await page.getByRole("button", { name: "Zapisz nowe hasło" }).click();
    await expect(page).toHaveURL("/logowanie?haslo=zmienione");
    await expect(formAlert(page)).toContainText("wszystkie urządzenia wylogowane");

    // „Wstecz”: strony z tokenem nie ma w historii (replaceState + router.replace).
    await page.goBack();
    await expect(page).toHaveURL("/nie-pamietam-hasla");

    await page.goto("/logowanie");
    await fillLogin(page, a.email, "zupelnie-nowe-haslo-1");
    await expect(page).toHaveURL("/pulpit");

    // Ponowne użycie linku → czytelny komunikat.
    await page.goto(link ?? "");
    await page.getByLabel("Nowe hasło").fill("jeszcze-inne-haslo-2");
    await page.getByRole("button", { name: "Zapisz nowe hasło" }).click();
    await expect(formAlert(page)).toContainText("Link do ustawienia hasła jest nieważny");
  });

  test("ten sam komunikat dla nieistniejącego konta (bez zdradzania)", async ({ page }) => {
    await page.goto("/nie-pamietam-hasla");
    await page.getByLabel("E-mail").fill(email("nie-ma"));
    await page.getByRole("button", { name: "Wyślij link" }).click();
    await expect(formAlert(page)).toContainText("Jeśli konto z tym adresem istnieje");
  });

  test("link bez tokenu → wyjaśnienie i link do nowego", async ({ page }) => {
    await page.goto("/ustaw-haslo");
    await expect(formAlert(page)).toContainText("Ten link jest niepełny");
    await expect(page.getByRole("link", { name: "Poproś o nowy link" })).toBeVisible();
  });
});

test.describe("sesja", () => {
  test("Wyloguj → logowanie; pulpit znika z historii, a sesja w API jest unieważniona", async ({
    page,
  }) => {
    const a = await createAccount("wyloguj");
    await loginViaApi(page, a);
    await page.goto("/regulamin");
    await page.goto("/");
    await page.getByRole("button", { name: "Wyloguj" }).click();
    await expect(page).toHaveURL("/logowanie");
    // replace(): „wstecz” prowadzi do strony SPRZED pulpitu, nie do pulpitu.
    await page.goBack();
    await expect(page).toHaveURL("/regulamin");
    await page.goto("/pulpit");
    await expect(page).toHaveURL("/logowanie?dalej=%2Fpulpit");
  });

  test("księgowa w dwóch firmach przełącza firmę", async ({ page }) => {
    const a = await createAccount("ksiegowa", { tenantName: "Biuro Rachunkowe" });
    const other = await createAccount("klient", { tenantName: "Czysty Dom" });
    await addMembership(a.userId, other.tenantId, "accountant");
    await loginViaApi(page, a);
    await page.goto("/");
    const select = page.getByLabel("Firma");
    await expect(select.locator("option:checked")).toHaveText("Biuro Rachunkowe");
    await select.selectOption({ label: "Czysty Dom" });
    await expect(select.locator("option:checked")).toHaveText("Czysty Dom");
    await page.reload();
    await expect(page.getByLabel("Firma").locator("option:checked")).toHaveText("Czysty Dom");
  });
});

test.describe("dostępność ekranów konta (axe-core, WCAG 2.1 AA)", () => {
  for (const path of ["/", "/logowanie", "/rejestracja", "/nie-pamietam-hasla", "/regulamin"]) {
    test(`${path}: brak poważnych naruszeń`, async ({ page }) => {
      await page.goto(path);
      expect(await axeSerious(page)).toEqual([]);
    });
  }

  test("logowanie ze stanem błędu: brak poważnych naruszeń", async ({ page }) => {
    await page.goto("/logowanie");
    await fillLogin(page, email("axe"), "zle-haslo-123");
    await expect(formAlert(page)).toBeVisible();
    expect(await axeSerious(page)).toEqual([]);
  });
});
