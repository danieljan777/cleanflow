import "reflect-metadata";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import { calculateInvoice, type InvoiceVatRate } from "@cleanflow/shared";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e Etap 3, krok 11c-2a: szkice faktur (CRUD), kwoty liczone przez serwer, niezmienność wystawionej,
 * ochrona klienta z fakturą, role i izolacja firm. Reguły liczenia: `packages/shared/src/invoices.test.ts`,
 * ograniczenia i triggery: `packages/db/test/invoices.test.ts`.
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-faktur";
const BUYER_NIP = "1234563218";
const UNKNOWN_ID = "0198f2c4-7a52-7c1e-9d3e-5b0a1c2d3e4f";

let testDb: TestDatabase;
let admin: pg.Pool;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let ORIGIN: string;
const cleanups: (() => Promise<unknown>)[] = [];

const http = () => request(app.getHttpServer() as Server);
const authed = (method: "get" | "post" | "put" | "delete", path: string, cookie: string) =>
  http()[method](path).set("Origin", ORIGIN).set("Cookie", cookie);

function sessionCookie(res: request.Response): string {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  const all = h === undefined ? [] : Array.isArray(h) ? h : [h];
  return (
    all.find((c) => c.startsWith("cf_session=") && !c.startsWith("cf_session=;"))?.split(";")[0] ??
    ""
  );
}

interface Account {
  cookie: string;
  userId: string;
  tenantId: string;
}

async function register(local: string): Promise<Account> {
  const res = await authed("post", "/auth/register", "").send({
    companyName: `Firma ${local}`,
    acceptTerms: true,
    fullName: "Ola Nowak",
    email: `${local}-${RUN}@x.pl`,
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const body = res.body as { user: { id: string }; tenant: { id: string } };
  return { cookie: sessionCookie(res), userId: body.user.id, tenantId: body.tenant.id };
}

const setRole = (a: Account, role: string) =>
  admin.query(`update memberships set role = $1 where user_id = $2 and tenant_id = $3`, [
    role,
    a.userId,
    a.tenantId,
  ]);

async function createClient(
  a: Account,
  body: object = { kind: "company", name: "Biuro Przykładowe Sp. z o.o.", nip: BUYER_NIP },
): Promise<string> {
  const res = await authed("post", "/clients", a.cookie).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }).id;
}

const line = (extra: object = {}) => ({
  name: "Sprzątanie biura",
  quantityMilli: 1000,
  unitPriceCents: 100_000,
  vatRate: "23",
  ...extra,
});

const draftBody = (clientId: string, extra: object = {}) => ({
  clientId,
  lines: [line()],
  ...extra,
});

interface InvoiceView {
  id: string;
  status: string;
  number: string | null;
  clientId: string;
  buyerName: string;
  buyerNip: string | null;
  buyerAddressLine1: string | null;
  issueDate: string | null;
  saleDate: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  paymentDueDate: string | null;
  paymentForm: number | null;
  bankAccount: string | null;
  notes: string | null;
  exemptionBasis: string | null;
  lines: {
    position: number;
    name: string;
    unit: string | null;
    quantityMilli: number;
    unitPriceCents: number;
    vatRate: InvoiceVatRate;
    netCents: number;
  }[];
  vatSummary: { rate: string; netCents: number; vatCents: number; grossCents: number }[];
  totalNetCents: number;
  totalVatCents: number;
  totalGrossCents: number;
  updatedAt: string;
}

async function createDraft(a: Account, body: object): Promise<InvoiceView> {
  const res = await authed("post", "/invoices", a.cookie).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as InvoiceView;
}

/** Wystawia fakturę bezpośrednio w bazie (API wystawiania dojdzie w 11c-2b), z poprawnym podsumowaniem VAT. */
async function issueViaDb(a: Account, inv: InvoiceView): Promise<void> {
  const series = (
    await admin.query<{ id: string }>(
      `insert into invoice_series (tenant_id, name, pattern) values ($1, $2, 'FV/{N}') returning id`,
      [a.tenantId, `Seria-${randomBytes(4).toString("hex")}`],
    )
  ).rows[0]?.id;
  const calc = calculateInvoice(inv.lines);
  for (const b of calc.byRate) {
    await admin.query(
      `insert into invoice_vat_summary (tenant_id, invoice_id, rate, net_cents, vat_cents) values ($1, $2, $3, $4, $5)`,
      [a.tenantId, inv.id, b.rate, b.netCents, b.vatCents],
    );
  }
  await admin.query(
    `update invoices set status = 'issued', number = $2, series_id = $3, issue_date = '2026-11-23',
       issued_at = now(), seller_name = 'Sprzedawca', seller_nip = '7334857945',
       seller_address_l1 = 'ul. Testowa 1', seller_vat_status = 'active' where id = $1`,
    [inv.id, `FV/${randomBytes(4).toString("hex")}`, series],
  );
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  cleanups.push(() => testDb.drop());
  admin = new pg.Pool(testDb.admin);
  cleanups.push(() => admin.end());
  vk = await createTestValkey();
  cleanups.push(() => vk.cleanup());
  config = { ...vk.config, POSTGRES_DB: testDb.name };
  ORIGIN = config.WEB_ORIGINS[0] ?? "";
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  cleanups.push(() => app.close());
  await app.init();
}, 60_000);

afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

beforeEach(async () => {
  const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}rl:*`);
  if (keys.length) await vk.valkey.client.del(...keys);
});

describe("tworzenie szkicu", () => {
  it("sam klient: pusty szkic z nabywcą skopiowanym z klienta (nazwa i NIP)", async () => {
    const a = await register("pusty");
    const clientId = await createClient(a);
    const inv = await createDraft(a, { clientId });
    expect(inv).toMatchObject({
      status: "draft",
      kind: "VAT",
      number: null,
      seriesId: null,
      clientId,
      buyerName: "Biuro Przykładowe Sp. z o.o.",
      buyerNip: BUYER_NIP,
      sellerName: null,
      sellerNip: null,
      issuedAt: null,
      lines: [],
      vatSummary: [],
      totalNetCents: 0,
      totalVatCents: 0,
      totalGrossCents: 0,
    });
  });

  it("kwoty liczy serwer: 1 × 1000,00 zł przy 23% → VAT 230,00 zł, brutto 1230,00 zł", async () => {
    const a = await register("kwoty");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    expect(inv.lines).toEqual([
      {
        position: 1,
        name: "Sprzątanie biura",
        unit: null,
        quantityMilli: 1000,
        unitPriceCents: 100_000,
        vatRate: "23",
        netCents: 100_000,
      },
    ]);
    expect(inv.vatSummary).toEqual([
      { rate: "23", netCents: 100_000, vatCents: 23_000, grossCents: 123_000 },
    ]);
    expect([inv.totalNetCents, inv.totalVatCents, inv.totalGrossCents]).toEqual([
      100_000, 23_000, 123_000,
    ]);
  });

  it("wiele stawek i ułamkowe ilości: wynik identyczny z calculateInvoice (jedna reguła zaokrągleń)", async () => {
    const a = await register("mieszane");
    const lines = [
      line({ quantityMilli: 2500, unitPriceCents: 3333, vatRate: "23" }), // 8332,5 → 8333
      line({ name: "Mycie okien", quantityMilli: 333, unitPriceCents: 100, vatRate: "8" }),
      line({ name: "Zwolnione", quantityMilli: 1000, unitPriceCents: 5_000, vatRate: "zw" }),
      line({ name: "Trzy grosze", quantityMilli: 1000, unitPriceCents: 33, vatRate: "23" }),
    ];
    const inv = await createDraft(a, draftBody(await createClient(a), { lines }));
    const expected = calculateInvoice(lines as never);
    expect(inv.lines.map((l) => l.netCents)).toEqual(expected.lines.map((l) => l.netCents));
    expect(inv.vatSummary).toEqual(expected.byRate);
    expect([inv.totalNetCents, inv.totalVatCents, inv.totalGrossCents]).toEqual([
      expected.totalNetCents,
      expected.totalVatCents,
      expected.totalGrossCents,
    ]);
    expect(inv.lines.map((l) => l.position)).toEqual([1, 2, 3, 4]);
  });

  it("nabywca można nadpisać: własna nazwa, brak NIP-u (null) i adres", async () => {
    const a = await register("nabywca");
    const inv = await createDraft(a, {
      clientId: await createClient(a),
      buyerName: "  Inna Nazwa  ",
      buyerNip: null,
      buyerAddressLine1: "ul. Przykładowa 5",
    });
    expect(inv).toMatchObject({
      buyerName: "Inna Nazwa",
      buyerNip: null,
      buyerAddressLine1: "ul. Przykładowa 5",
    });
  });

  it("rachunek bankowy: domyślnie z profilu firmy, własny go nadpisuje; daty wracają bez przesunięcia dnia", async () => {
    const a = await register("rachunek");
    const profile = await authed("put", "/tenant/profile", a.cookie).send({
      name: "Firma rachunek",
      vatStatus: "active",
      bankAccount: "61 1090 1014 0000 0712 1981 2874",
    });
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    const clientId = await createClient(a);

    const inherited = await createDraft(a, { clientId });
    expect(inherited.bankAccount).toBe("61109010140000071219812874");

    const own = await createDraft(a, {
      clientId,
      bankAccount: "PL 11 1140 2004 0000 3002 0135 5387",
      issueDate: "2026-11-23",
      saleDate: "2026-11-01",
      periodFrom: "2026-11-01",
      periodTo: "2026-11-30",
      paymentDueDate: "2026-12-07",
      paymentForm: 6,
      exemptionBasis: "Art. 43 ust. 1 pkt 38",
      notes: "Dziękujemy",
    });
    expect(own).toMatchObject({
      bankAccount: "11114020040000300201355387",
      issueDate: "2026-11-23",
      saleDate: "2026-11-01",
      periodFrom: "2026-11-01",
      periodTo: "2026-11-30",
      paymentDueDate: "2026-12-07",
      paymentForm: 6,
      exemptionBasis: "Art. 43 ust. 1 pkt 38",
      notes: "Dziękujemy",
    });
  });

  it("nieistniejący klient i klient innej firmy → 404 invoices.client_not_found", async () => {
    const a = await register("klient-a");
    const b = await register("klient-b");
    const foreign = await createClient(b);
    for (const clientId of [UNKNOWN_ID, foreign]) {
      const res = await authed("post", "/invoices", a.cookie).send({ clientId });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ code: "invoices.client_not_found" });
    }
  });

  it.each([
    ["brak klienta", {}, { clientId: "client_id_invalid" }],
    ["zły identyfikator klienta", { clientId: "x" }, { clientId: "client_id_invalid" }],
    [
      "błędy pozycji ze ścieżką wiersza",
      { lines: [line(), line({ vatRate: "7" }), line({ quantityMilli: 0 })] },
      { "lines.1.vatRate": "vat_rate_invalid", "lines.2.quantityMilli": "quantity_invalid" },
    ],
    [
      "ponad 100 pozycji",
      { lines: Array.from({ length: 101 }, () => line()) },
      { lines: "lines_too_many" },
    ],
    ["okres z jedną datą", { periodFrom: "2026-11-01" }, { periodTo: "period_incomplete" }],
    ["zły NIP nabywcy", { buyerNip: "1234563219" }, { buyerNip: "nip_invalid" }],
    ["zła forma płatności", { paymentForm: 9 }, { paymentForm: "payment_form_invalid" }],
    [
      "wartość faktury ponad limit",
      {
        lines: Array.from({ length: 3 }, () =>
          line({ quantityMilli: 9000, unitPriceCents: 100_000_000, vatRate: "zw" }),
        ),
      },
      { lines: "invoice_total_too_large" },
    ],
  ])("walidacja: %s → 400 z kodami pól", async (_label, patch, fields) => {
    const a = await register(`walid-${randomBytes(3).toString("hex")}`);
    const clientId = await createClient(a);
    const body = "clientId" in patch || _label === "brak klienta" ? patch : { clientId, ...patch };
    const res = await authed("post", "/invoices", a.cookie).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body).toEqual({ code: "validation.failed", fields });
    const list = await authed("get", "/invoices", a.cookie);
    expect(list.body).toEqual([]);
  });
});

describe("odczyt i lista", () => {
  it("GET :id zwraca to samo co utworzenie; nieznany, zły format i cudza faktura → 404", async () => {
    const a = await register("odczyt-a");
    const b = await register("odczyt-b");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    const got = await authed("get", `/invoices/${inv.id}`, a.cookie);
    expect(got.status).toBe(200);
    expect(got.body).toEqual(inv);

    for (const [cookie, id] of [
      [a.cookie, UNKNOWN_ID],
      [a.cookie, "nie-uuid"],
      [b.cookie, inv.id],
    ] as const) {
      const res = await authed("get", `/invoices/${id}`, cookie);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ code: "invoices.not_found" });
    }
  });

  it("lista: najnowsze pierwsze, filtry status i clientId, limit; cudze faktury niewidoczne", async () => {
    const a = await register("lista-a");
    const b = await register("lista-b");
    const c1 = await createClient(a);
    const c2 = await createClient(a, { kind: "individual", name: "Jan Prywatny" });
    const first = await createDraft(a, draftBody(c1));
    const second = await createDraft(a, draftBody(c2));
    const third = await createDraft(a, draftBody(c1));
    await createDraft(b, draftBody(await createClient(b)));
    await issueViaDb(a, second);

    const all = await authed("get", "/invoices", a.cookie);
    expect(all.status).toBe(200);
    expect((all.body as { id: string }[]).map((r) => r.id)).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
    expect((all.body as Record<string, unknown>[])[0]).toEqual({
      id: third.id,
      status: "draft",
      number: null,
      clientId: c1,
      buyerName: "Biuro Przykładowe Sp. z o.o.",
      issueDate: null,
      totalNetCents: 100_000,
      totalVatCents: 23_000,
      totalGrossCents: 123_000,
      createdAt: expect.any(String) as string,
    });

    const ids = async (query: string) =>
      ((await authed("get", `/invoices${query}`, a.cookie)).body as { id: string }[]).map(
        (r) => r.id,
      );
    expect(await ids("?status=draft")).toEqual([third.id, first.id]);
    expect(await ids("?status=issued")).toEqual([second.id]);
    expect(await ids(`?clientId=${c2}`)).toEqual([second.id]);
    expect(await ids(`?clientId=${c1}&status=draft`)).toEqual([third.id, first.id]);
    expect(await ids("?limit=2")).toEqual([third.id, second.id]);
  });

  it.each([
    ["?status=zly", { status: "status_invalid" }],
    ["?clientId=x", { clientId: "client_id_invalid" }],
    ["?limit=0", { limit: "limit_invalid" }],
    ["?limit=201", { limit: "limit_invalid" }],
    ["?limit=abc", { limit: "limit_invalid" }],
    ["?limit=1&limit=2", { limit: "limit_invalid" }],
  ])("lista %s → 400 z kodem pola", async (query, fields) => {
    const a = await register(`lista-bad-${randomBytes(3).toString("hex")}`);
    const res = await authed("get", `/invoices${query}`, a.cookie);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "validation.failed", fields });
  });
});

describe("edycja szkicu (PUT)", () => {
  const put = (a: Account, id: string, body: object) =>
    authed("put", `/invoices/${id}`, a.cookie).send(body);

  it("zastępuje treść i pozycje, przelicza sumy, numeruje pozycje od 1, odświeża updatedAt", async () => {
    const a = await register("put-zastap");
    const clientId = await createClient(a);
    const inv = await createDraft(a, draftBody(clientId, { notes: "Stara uwaga" }));
    await new Promise((r) => setTimeout(r, 15));
    const res = await put(a, inv.id, {
      buyerName: "Nowa Nazwa Nabywcy",
      buyerNip: "123-456-32-18",
      lines: [
        line({ name: "Okna", quantityMilli: 2000, unitPriceCents: 5_000, vatRate: "8" }),
        line({ name: "Podłogi", quantityMilli: 1000, unitPriceCents: 12_345, vatRate: "23" }),
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const view = res.body as InvoiceView;
    expect(view.clientId).toBe(clientId);
    expect(view).toMatchObject({
      buyerName: "Nowa Nazwa Nabywcy",
      buyerNip: "1234563218",
      notes: null,
    });
    expect(view.lines.map((l) => [l.position, l.name])).toEqual([
      [1, "Okna"],
      [2, "Podłogi"],
    ]);
    const expected = calculateInvoice([
      { quantityMilli: 2000, unitPriceCents: 5_000, vatRate: "8" },
      { quantityMilli: 1000, unitPriceCents: 12_345, vatRate: "23" },
    ]);
    expect([view.totalNetCents, view.totalVatCents, view.totalGrossCents]).toEqual([
      expected.totalNetCents,
      expected.totalVatCents,
      expected.totalGrossCents,
    ]);
    expect(Date.parse(view.updatedAt)).toBeGreaterThan(Date.parse(inv.updatedAt));
    expect((await authed("get", `/invoices/${inv.id}`, a.cookie)).body).toEqual(view);
  });

  it("pełne zastąpienie: pominięte pola opcjonalne są czyszczone, puste pozycje dozwolone", async () => {
    const a = await register("put-czysc");
    const inv = await createDraft(
      a,
      draftBody(await createClient(a), {
        issueDate: "2026-11-23",
        paymentForm: 6,
        notes: "x",
        buyerAddressLine1: "ul. Stara 1",
      }),
    );
    const res = await put(a, inv.id, { buyerName: "Biuro" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      buyerNip: null,
      buyerAddressLine1: null,
      issueDate: null,
      paymentForm: null,
      notes: null,
      bankAccount: null,
      lines: [],
      totalGrossCents: 0,
    });
  });

  it("nazwa nabywcy jest wymagana; błędne pozycje → 400 i nic się nie zmienia", async () => {
    const a = await register("put-walid");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    const noName = await put(a, inv.id, { lines: [line()] });
    expect(noName.status).toBe(400);
    expect(noName.body).toEqual({
      code: "validation.failed",
      fields: { buyerName: "buyer_name_required" },
    });
    const badLine = await put(a, inv.id, { buyerName: "X", lines: [line({ vatRate: "7" })] });
    expect(badLine.status).toBe(400);
    expect((await authed("get", `/invoices/${inv.id}`, a.cookie)).body).toEqual(inv);
  });

  it("nieznana i cudza faktura → 404", async () => {
    const a = await register("put-404-a");
    const b = await register("put-404-b");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    expect((await put(a, UNKNOWN_ID, { buyerName: "X" })).status).toBe(404);
    const foreign = await put(b, inv.id, { buyerName: "Włamanie" });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ code: "invoices.not_found" });
    expect(
      ((await authed("get", `/invoices/${inv.id}`, a.cookie)).body as InvoiceView).buyerName,
    ).not.toBe("Włamanie");
  });

  it("wystawionej faktury nie da się zmienić: 409 invoices.immutable, dane bez zmian", async () => {
    const a = await register("put-wystawiona");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    await issueViaDb(a, inv);
    const res = await put(a, inv.id, {
      buyerName: "Po wystawieniu",
      lines: [line({ unitPriceCents: 1 })],
    });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "invoices.immutable" });
    const after = (await authed("get", `/invoices/${inv.id}`, a.cookie)).body as InvoiceView;
    expect(after).toMatchObject({
      status: "issued",
      buyerName: inv.buyerName,
      totalGrossCents: 123_000,
    });
    expect(after.vatSummary).toEqual([
      { rate: "23", netCents: 100_000, vatCents: 23_000, grossCents: 123_000 },
    ]);
  });

  it("równoległe zapisy się nie mieszają: pozycje i sumy zawsze pochodzą z jednego zapisu", async () => {
    const a = await register("put-rownolegle");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    const bodies = Array.from({ length: 6 }, (_, i) => ({
      buyerName: `Zapis ${String(i + 1)}`,
      lines: Array.from({ length: i + 1 }, (_, j) =>
        line({ name: `Z${String(i + 1)}-P${String(j + 1)}`, unitPriceCents: 1_000 * (i + 1) }),
      ),
    }));
    const results = await Promise.all(bodies.map((b) => put(a, inv.id, b)));
    for (const r of results) expect(r.status, JSON.stringify(r.body)).toBe(200);

    const final = (await authed("get", `/invoices/${inv.id}`, a.cookie)).body as InvoiceView;
    expect(final.lines.map((l) => l.position)).toEqual(final.lines.map((_, i) => i + 1));
    const winner = bodies.find((b) => b.buyerName === final.buyerName);
    expect(winner, "nazwa nabywcy musi pochodzić z jednego z zapisów").toBeDefined();
    expect(final.lines.map((l) => l.name)).toEqual(winner?.lines.map((l) => l.name));
    const expected = calculateInvoice(final.lines);
    expect(final.totalGrossCents).toBe(expected.totalGrossCents);
  });
});

describe("usuwanie szkicu", () => {
  it("usuwa szkic wraz z pozycjami; potem 404", async () => {
    const a = await register("del-szkic");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    const res = await authed("delete", `/invoices/${inv.id}`, a.cookie);
    expect(res.status).toBe(204);
    expect((await authed("get", `/invoices/${inv.id}`, a.cookie)).status).toBe(404);
    expect((await authed("delete", `/invoices/${inv.id}`, a.cookie)).status).toBe(404);
    const left = await admin.query(`select 1 from invoice_lines where invoice_id = $1`, [inv.id]);
    expect(left.rowCount).toBe(0);
  });

  it("wystawionej faktury nie da się usunąć: 409 invoices.immutable, faktura nadal istnieje", async () => {
    const a = await register("del-wystawiona");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    await issueViaDb(a, inv);
    const res = await authed("delete", `/invoices/${inv.id}`, a.cookie);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "invoices.immutable" });
    expect((await authed("get", `/invoices/${inv.id}`, a.cookie)).status).toBe(200);
  });

  it("cudzej faktury nie da się usunąć (404)", async () => {
    const a = await register("del-a");
    const b = await register("del-b");
    const inv = await createDraft(a, draftBody(await createClient(a)));
    expect((await authed("delete", `/invoices/${inv.id}`, b.cookie)).status).toBe(404);
    expect((await authed("get", `/invoices/${inv.id}`, a.cookie)).status).toBe(200);
  });
});

describe("klient z fakturą", () => {
  it("nie da się go usunąć (409 clients.has_invoices, klient i faktura nietknięci); po usunięciu szkicu już tak", async () => {
    const a = await register("klient-faktura");
    const clientId = await createClient(a);
    const inv = await createDraft(a, draftBody(clientId));

    const blocked = await authed("delete", `/clients/${clientId}`, a.cookie);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toEqual({ code: "clients.has_invoices" });
    expect((await authed("get", `/clients/${clientId}`, a.cookie)).status).toBe(200);
    expect((await authed("get", `/invoices/${inv.id}`, a.cookie)).status).toBe(200);

    expect((await authed("delete", `/invoices/${inv.id}`, a.cookie)).status).toBe(204);
    expect((await authed("delete", `/clients/${clientId}`, a.cookie)).status).toBe(204);
  });

  it("klienta z wystawioną fakturą nie da się usunąć nawet po skasowaniu zleceń i obiektów", async () => {
    const a = await register("klient-wystawiona");
    const clientId = await createClient(a);
    const inv = await createDraft(a, draftBody(clientId));
    await issueViaDb(a, inv);
    const res = await authed("delete", `/clients/${clientId}`, a.cookie);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "clients.has_invoices" });
  });
});

describe("role (guard)", () => {
  it.each([
    ["owner", true],
    ["manager", true],
    ["accountant", true],
    ["team_leader", false],
    ["worker", false],
  ] as const)("rola %s: dostęp do faktur = %s", async (role, allowed) => {
    const a = await register(`rola-${role}`);
    const clientId = await createClient(a);
    const existing = await createDraft(a, draftBody(clientId));
    await setRole(a, role);

    // Po kolei, nie równolegle: ostatnie wywołanie (DELETE) usuwa fakturę, na której działają poprzednie.
    const results: request.Response[] = [];
    results.push(await authed("get", "/invoices", a.cookie));
    results.push(await authed("post", "/invoices", a.cookie).send(draftBody(clientId)));
    results.push(await authed("get", `/invoices/${existing.id}`, a.cookie));
    results.push(
      await authed("put", `/invoices/${existing.id}`, a.cookie).send({ buyerName: "Zmiana roli" }),
    );
    results.push(await authed("delete", `/invoices/${existing.id}`, a.cookie));
    const statuses = results.map((r) => r.status);
    if (allowed) {
      expect(
        statuses.every((s) => s < 300),
        JSON.stringify(statuses),
      ).toBe(true);
    } else {
      expect(statuses).toEqual([403, 403, 403, 403, 403]);
      for (const r of results) expect(r.body).toEqual({ code: "auth.forbidden" });
      const stillThere = await admin.query(`select buyer_name from invoices where id = $1`, [
        existing.id,
      ]);
      expect(stillThere.rows[0]).toEqual({ buyer_name: existing.buyerName });
    }
  });

  it("bez sesji → 401", async () => {
    const res = await http().get("/invoices").set("Origin", ORIGIN);
    expect(res.status).toBe(401);
  });
});
