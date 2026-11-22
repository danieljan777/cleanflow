import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WEB_URL } from "./config.ts";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Etap 2, krok 8c-2: kolizje ekip w UI (ostrzeżenie, nie blokada). Logika liczenia jest
 * przetestowana w apps/api/test/jobs.e2e.test.ts – tu sprawdzamy, że użytkownik ją widzi:
 * plakietka na liście i w kalendarzu, ramka z linkami w szczegółach, zniknięcie po zmianie terminu.
 * Dane tworzymy przez API (szybko i deterministycznie); daty z offsetem +01:00 (CET, 10.03.2027).
 */
async function create(page: Page, path: string, data: object): Promise<{ id: string }> {
  const res = await page.request.post(`/api${path}`, { headers: { Origin: WEB_URL }, data });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: string };
}

const BADGE = "Kolizja";
const NOTICE_HEADING = "Pracownik ma w tym czasie inne zlecenia";

test("kolizja ekip: plakietki, ramka w szczegółach i kalendarz; znika po zmianie terminu", async ({
  page,
}) => {
  const a = await createAccount("kolizje-ui");
  await loginViaApi(page, a);

  const employee = { employmentType: "zlecenie", rateType: "hourly", rateCents: 3000 };
  const ola = await create(page, "/employees", { fullName: "Ola Kolizja", ...employee });
  const jan = await create(page, "/employees", { fullName: "Jan Obok", ...employee });
  const alfaClient = await create(page, "/clients", { kind: "individual", name: "Klient Alfa" });
  const betaClient = await create(page, "/clients", { kind: "individual", name: "Klient Beta" });
  const gammaClient = await create(page, "/clients", { kind: "individual", name: "Klient Gamma" });

  const job = (
    clientId: string,
    employeeId: string,
    scheduledAt: string,
    durationMinutes: number,
  ) =>
    create(page, "/jobs", {
      clientId,
      employeeId,
      scheduledAt,
      durationMinutes,
      priceCents: 1000,
      status: "zaplanowane",
    });
  const alfa = await job(alfaClient.id, ola.id, "2027-03-10T10:00:00+01:00", 90); // 10:00–11:30
  const beta = await job(betaClient.id, ola.id, "2027-03-10T11:00:00+01:00", 60); // 11:00–12:00
  await job(gammaClient.id, jan.id, "2027-03-10T10:00:00+01:00", 90); // inny pracownik

  // Lista: plakietka tylko przy dwóch kolidujących zleceniach (nie przy trzecim).
  await page.goto("/zlecenia");
  await expect(page.getByText(BADGE, { exact: true })).toHaveCount(2);

  // Szczegóły: ramka z linkiem do drugiego zlecenia i jego godzinami.
  await page.goto(`/zlecenia/${alfa.id}`);
  const notice = page.getByTestId("conflict-notice");
  await expect(notice.getByRole("heading", { name: NOTICE_HEADING })).toBeVisible();
  await expect(notice).toContainText("10 marca 2027, 11:00–12:00");
  await expect(notice.getByRole("link", { name: "Klient Beta" })).toBeVisible();
  await expect(notice).not.toContainText("Klient Alfa");
  await expect(notice).not.toContainText("Klient Gamma");

  // Link prowadzi do drugiego zlecenia, które wskazuje z powrotem na pierwsze.
  await notice.getByRole("link", { name: "Klient Beta" }).click();
  await expect(page).toHaveURL(new RegExp(`/zlecenia/${beta.id}$`));
  await expect(page.getByTestId("conflict-notice")).toContainText("Klient Alfa");
  await expect(page.getByTestId("conflict-notice")).toContainText("10:00–11:30");

  // Kalendarz: karty w widoku tygodnia i oznaczenie dnia w widoku miesiąca.
  const week = "/kalendarz?od=2027-03-10&view=tydzien";
  const month = "/kalendarz?od=2027-03-10&view=miesiac";
  await page.goto(week);
  await expect(page.getByText(BADGE, { exact: true })).toHaveCount(2);
  await page.goto(month);
  await expect(page.getByRole("link", { name: /kolizja ekip/ })).toHaveCount(1);

  // Dostępność stron z ostrzeżeniami.
  for (const url of ["/zlecenia", `/zlecenia/${alfa.id}`, week, month]) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations, `${url}\n${JSON.stringify(results.violations, null, 2)}`).toEqual(
      [],
    );
  }

  // Przesunięcie drugiego zlecenia zdejmuje kolizję wszędzie (liczone przy odczycie).
  const moved = await page.request.patch(`/api/jobs/${beta.id}`, {
    headers: { Origin: WEB_URL },
    data: {
      clientId: betaClient.id,
      employeeId: ola.id,
      scheduledAt: "2027-03-10T13:00:00+01:00",
      durationMinutes: 60,
      priceCents: 1000,
      status: "zaplanowane",
    },
  });
  expect(moved.status(), await moved.text()).toBe(200);

  await page.goto("/zlecenia");
  await expect(page.getByText(BADGE, { exact: true })).toHaveCount(0);
  await page.goto(`/zlecenia/${alfa.id}`);
  await expect(page.getByTestId("conflict-notice")).toHaveCount(0);
  await page.goto(week);
  await expect(page.getByText(BADGE, { exact: true })).toHaveCount(0);
  await page.goto(month);
  await expect(page.getByRole("link", { name: /kolizja ekip/ })).toHaveCount(0);
});
