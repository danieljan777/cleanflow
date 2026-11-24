import "reflect-metadata";
import { randomBytes, randomInt } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e Etap 3, krok 11c-1: profil firmy (dane sprzedawcy do faktur) i guard ról.
 * Walidacja pól jest przetestowana jednostkowo w `packages/shared/src/tenant-profile.test.ts`,
 * kolumny i ograniczenia w `packages/db/test/invoices.test.ts`; tu: HTTP, role, NIP, demo, izolacja firm.
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-profilu";

/** NIP musi być unikalny w całej bazie testowej (unikalność `tenants_nip_unique`), więc każdy test losuje własny. */
function uniqueNip(): string {
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  for (;;) {
    const digits = [1 + randomInt(9), ...Array.from({ length: 8 }, () => randomInt(10))];
    const control = digits.reduce((sum, d, i) => sum + d * (weights[i] ?? 0), 0) % 11;
    if (control !== 10) return [...digits, control].join("");
  }
}

let testDb: TestDatabase;
let admin: pg.Pool;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let ORIGIN: string;
const cleanups: (() => Promise<unknown>)[] = [];

const http = () => request(app.getHttpServer() as Server);
const authed = (method: "get" | "post" | "put", path: string, cookie: string) =>
  http()[method](path).set("Origin", ORIGIN).set("Cookie", cookie);
const getProfile = (cookie: string) => authed("get", "/tenant/profile", cookie);
const putProfile = (cookie: string, body: object) =>
  authed("put", "/tenant/profile", cookie).send(body);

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
  name: string;
}

async function register(local: string, nip?: string): Promise<Account> {
  const res = await authed("post", "/auth/register", "").send({
    companyName: `Firma ${local}`,
    ...(nip ? { nip } : {}),
    acceptTerms: true,
    fullName: "Ola Nowak",
    email: `${local}-${RUN}@x.pl`,
    password: PASSWORD,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const body = res.body as { user: { id: string }; tenant: { id: string } };
  return {
    cookie: sessionCookie(res),
    userId: body.user.id,
    tenantId: body.tenant.id,
    name: `Firma ${local}`,
  };
}

const setRole = (a: Account, role: string) =>
  admin.query(`update memberships set role = $1 where user_id = $2 and tenant_id = $3`, [
    role,
    a.userId,
    a.tenantId,
  ]);

const fullProfile = {
  name: "Czysto i Sprawnie Sp. z o.o.",
  addressLine1: "ul. Testowa 1/2",
  addressLine2: "00-001 Warszawa",
  bankAccount: "61 1090 1014 0000 0712 1981 2874",
  vatStatus: "active",
};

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

describe("odczyt i zapis profilu (właściciel)", () => {
  it("bez sesji → 401", async () => {
    const res = await http().get("/tenant/profile").set("Origin", ORIGIN);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ code: "auth.unauthenticated" });
  });

  it("nowa firma ma pusty profil: czynny podatnik VAT, bez NIP-u, adresu i rachunku", async () => {
    const a = await register("pusty");
    const res = await getProfile(a.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      name: a.name,
      nip: null,
      addressLine1: null,
      addressLine2: null,
      bankAccount: null,
      vatStatus: "active",
      vatExemptionBasis: null,
    });
  });

  it("zapisuje profil (teksty przycięte, rachunek bez spacji i prefiksu), GET zwraca to samo", async () => {
    const a = await register("zapis");
    const put = await putProfile(a.cookie, {
      ...fullProfile,
      name: "  Czysto i Sprawnie Sp. z o.o.  ",
      bankAccount: "PL 61 1090 1014 0000 0712 1981 2874",
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const expected = {
      name: "Czysto i Sprawnie Sp. z o.o.",
      nip: null,
      addressLine1: "ul. Testowa 1/2",
      addressLine2: "00-001 Warszawa",
      bankAccount: "61109010140000071219812874",
      vatStatus: "active",
      vatExemptionBasis: null,
    };
    expect(put.body).toEqual(expected);
    expect((await getProfile(a.cookie)).body).toEqual(expected);
  });

  it("zapis odświeża updated_at firmy", async () => {
    const a = await register("czas");
    const before = (
      await admin.query<{ updated_at: Date }>(`select updated_at from tenants where id = $1`, [
        a.tenantId,
      ])
    ).rows[0];
    await new Promise((r) => setTimeout(r, 20));
    expect((await putProfile(a.cookie, fullProfile)).status).toBe(200);
    const after = (
      await admin.query<{ updated_at: Date }>(`select updated_at from tenants where id = $1`, [
        a.tenantId,
      ])
    ).rows[0];
    expect(after?.updated_at.getTime()).toBeGreaterThan(before?.updated_at.getTime() ?? Infinity);
  });

  it("PUT czyści pola, których nie podano (adres, rachunek), a przejście na czynnego czyści podstawę zwolnienia", async () => {
    const a = await register("czyszczenie");
    expect(
      (
        await putProfile(a.cookie, {
          ...fullProfile,
          vatStatus: "exempt",
          vatExemptionBasis: "Art. 113 ust. 1 ustawy o VAT",
        })
      ).status,
    ).toBe(200);
    const cleared = await putProfile(a.cookie, {
      name: fullProfile.name,
      vatStatus: "active",
      addressLine1: null,
      bankAccount: "",
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body).toEqual({
      name: fullProfile.name,
      nip: null,
      addressLine1: null,
      addressLine2: null,
      bankAccount: null,
      vatStatus: "active",
      vatExemptionBasis: null,
    });
  });

  it("firma zwolniona z VAT: zapis z podstawą prawną", async () => {
    const a = await register("zwolniona");
    const res = await putProfile(a.cookie, {
      ...fullProfile,
      vatStatus: "exempt",
      vatExemptionBasis: "Art. 113 ust. 1 i 9 ustawy o VAT",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      vatStatus: "exempt",
      vatExemptionBasis: "Art. 113 ust. 1 i 9 ustawy o VAT",
    });
  });

  it.each([
    ["pusty obiekt", {}, { name: "company_name_required", vatStatus: "vat_status_invalid" }],
    [
      "zwolniona bez podstawy",
      { ...fullProfile, vatStatus: "exempt" },
      { vatExemptionBasis: "vat_exemption_basis_required" },
    ],
    [
      "czynna z podstawą zwolnienia",
      { ...fullProfile, vatExemptionBasis: "Art. 113" },
      { vatExemptionBasis: "vat_exemption_basis_not_allowed" },
    ],
    [
      "zły rachunek",
      { ...fullProfile, bankAccount: "abc" },
      { bankAccount: "bank_account_invalid" },
    ],
    [
      "za długi adres",
      { ...fullProfile, addressLine1: "x".repeat(513) },
      { addressLine1: "address_line1_too_long" },
    ],
    ["zły NIP", { ...fullProfile, nip: "1234563219" }, { nip: "nip_invalid" }],
    [
      "nieznany status VAT",
      { ...fullProfile, vatStatus: "inny" },
      { vatStatus: "vat_status_invalid" },
    ],
  ])("walidacja: %s → 400 z kodami pól", async (_label, body, fields) => {
    const a = await register(`walid-${randomBytes(3).toString("hex")}`);
    const res = await putProfile(a.cookie, body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "validation.failed", fields });
    // nic nie zostało zapisane
    expect(((await getProfile(a.cookie)).body as { name: string }).name).toBe(a.name);
  });

  it("PUT bez nagłówka Origin → 403 (ochrona CSRF działa także dla nowego endpointu)", async () => {
    const a = await register("csrf");
    const res = await http().put("/tenant/profile").set("Cookie", a.cookie).send(fullProfile);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ code: "auth.invalid_origin" });
  });
});

describe("NIP firmy", () => {
  it("ustawia NIP, gdy go brak (normalizacja: spacje, myślniki, prefiks PL)", async () => {
    const a = await register("nip-ustaw");
    const nip = uniqueNip();
    const formatted = `PL ${nip.slice(0, 3)}-${nip.slice(3, 6)}-${nip.slice(6, 8)}-${nip.slice(8)}`;
    const res = await putProfile(a.cookie, { ...fullProfile, nip: formatted });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { nip: string }).nip).toBe(nip);
  });

  it("ten sam NIP drugi raz jest bezpieczny; pominięcie NIP-u zostawia go bez zmian", async () => {
    const a = await register("nip-ten-sam");
    const nip = uniqueNip();
    expect((await putProfile(a.cookie, { ...fullProfile, nip })).status).toBe(200);
    const again = await putProfile(a.cookie, { ...fullProfile, nip });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((again.body as { nip: string }).nip).toBe(nip);
    const omitted = await putProfile(a.cookie, { ...fullProfile, name: "Nowa nazwa" });
    expect(omitted.status, JSON.stringify(omitted.body)).toBe(200);
    expect(omitted.body).toMatchObject({ name: "Nowa nazwa", nip });
  });

  it("zmiana istniejącego NIP-u → 409 profile.nip_locked, a cały zapis jest wycofany", async () => {
    const nip = uniqueNip();
    const a = await register("nip-zmiana", nip);
    const res = await putProfile(a.cookie, {
      ...fullProfile,
      name: "Próba zmiany",
      nip: uniqueNip(),
    });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "profile.nip_locked" });
    const after = (await getProfile(a.cookie)).body as {
      name: string;
      nip: string;
      addressLine1: string | null;
    };
    expect(after).toMatchObject({ name: a.name, nip, addressLine1: null });
  });

  it("NIP użyty przez inną firmę → 409 tenant.nip_taken", async () => {
    const taken = uniqueNip();
    await register("nip-zajety-a", taken);
    const b = await register("nip-zajety-b");
    const res = await putProfile(b.cookie, { ...fullProfile, nip: taken });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "tenant.nip_taken" });
    expect(((await getProfile(b.cookie)).body as { nip: string | null }).nip).toBeNull();
  });
});

describe("izolacja firm", () => {
  it("zapis profilu firmy A nie zmienia profilu firmy B", async () => {
    const a = await register("izol-a");
    const b = await register("izol-b");
    expect((await putProfile(a.cookie, { ...fullProfile, nip: uniqueNip() })).status).toBe(200);
    expect((await getProfile(b.cookie)).body).toEqual({
      name: b.name,
      nip: null,
      addressLine1: null,
      addressLine2: null,
      bankAccount: null,
      vatStatus: "active",
      vatExemptionBasis: null,
    });
  });
});

describe("role (guard)", () => {
  // [rola, oczekiwany status GET, oczekiwany status PUT]
  it.each([
    ["owner", 200, 200],
    ["accountant", 200, 200],
    ["manager", 200, 403],
    ["team_leader", 403, 403],
    ["worker", 403, 403],
  ] as const)("rola %s: GET → %i, PUT → %i", async (role, getStatus, putStatus) => {
    const a = await register(`rola-${role}`);
    await setRole(a, role);

    const read = await getProfile(a.cookie);
    expect(read.status, JSON.stringify(read.body)).toBe(getStatus);
    if (getStatus === 403) expect(read.body).toEqual({ code: "auth.forbidden" });

    const write = await putProfile(a.cookie, { ...fullProfile, name: "Zmiana przez rolę" });
    expect(write.status, JSON.stringify(write.body)).toBe(putStatus);
    if (putStatus === 403) expect(write.body).toEqual({ code: "auth.forbidden" });

    const stored = await admin.query<{ name: string }>(`select name from tenants where id = $1`, [
      a.tenantId,
    ]);
    expect(stored.rows[0]?.name).toBe(putStatus === 200 ? "Zmiana przez rolę" : a.name);
  });

  it("zmiana roli działa od razu, na tej samej sesji (rola jest czytana z bazy przy każdym żądaniu)", async () => {
    const a = await register("rola-na-zywo");
    expect((await putProfile(a.cookie, fullProfile)).status).toBe(200);
    await setRole(a, "worker");
    expect((await putProfile(a.cookie, fullProfile)).status).toBe(403);
    expect((await getProfile(a.cookie)).status).toBe(403);
    await setRole(a, "accountant");
    expect((await putProfile(a.cookie, fullProfile)).status).toBe(200);
  });

  it("endpointy bez @Roles (np. klienci) nadal działają dla każdej roli – brak niezamierzonych zmian", async () => {
    const a = await register("rola-inne");
    await setRole(a, "worker");
    const res = await authed("get", "/clients", a.cookie);
    expect(res.status).toBe(200);
  });
});

describe("konto demo", () => {
  it("zapis zablokowany (współdzielone konto), odczyt dozwolony, dane bez zmian", async () => {
    const a = await register("demo");
    await admin.query(`update tenants set is_demo = true where id = $1`, [a.tenantId]);
    const put = await putProfile(a.cookie, { ...fullProfile, name: "Zmiana na demo" });
    expect(put.status).toBe(403);
    expect(put.body).toEqual({ code: "auth.demo_locked" });
    const read = await getProfile(a.cookie);
    expect(read.status).toBe(200);
    expect((read.body as { name: string }).name).toBe(a.name);
  });
});
