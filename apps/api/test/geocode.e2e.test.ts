import "reflect-metadata";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * e2e kroku 10a: ustalanie lokalizacji obiektu klienta. Zamiast GUGiK – lokalny, fałszywy serwer UUG
 * o kształcie odpowiedzi ustalonym na prawdziwych zapytaniach (22–23.11.2026). Najważniejsze przypadki:
 * usługa zwraca „najbliższy” wynik także dla złego adresu („Puławska 88” → „Bysławska 88”, 0,53), więc
 * testujemy próg dokładności, niejednoznaczność, brak numeru i zapis tylko dla aktualnego adresu.
 */
const RUN = randomBytes(4).toString("hex");
const PASSWORD = "haslo-do-testow-geokodowania";
const TENANT_LIMIT = 5;

interface Upstream {
  status?: number;
  body?: unknown;
  raw?: string;
  delayMs?: number;
}
interface Hit {
  address: string;
  srid: string | null;
  accuracy: string | null;
}
interface SiteView {
  id: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  geocodeAccuracy: number | null;
  geocodeSource: string | null;
  geocodedAt: string | null;
}

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let appOff: INestApplication;
let fake: Server;
let ORIGIN: string;
const cleanups: (() => Promise<unknown>)[] = [];

let hits: Hit[] = [];
let respond: (query: string) => Upstream = () => ({ body: envelope([]) });

const server = (a: INestApplication) => a.getHttpServer() as Server;

// --- fałszywe odpowiedzi UUG (kształt jak prawdziwy; liczby jako teksty) ---
const candidate = (c: {
  street: string;
  number: string | null;
  x: string;
  y: string;
  accuracy: string;
}) => ({
  city: "Warszawa",
  citypart: null,
  street: c.street,
  number: c.number,
  teryt: "146501",
  x: c.x,
  y: c.y,
  accuracy: c.accuracy,
});
const envelope = (list: ReturnType<typeof candidate>[]) => ({
  type: "address",
  "max results limit": 15,
  "min accuracy limit": 0.4,
  "only exact numbers": 1,
  "found objects": list.length || null,
  "returned objects": list.length,
  results: list.length ? Object.fromEntries(list.map((c, i) => [String(i + 1), c])) : null,
  "request time": 0.006,
});
const SWIETOKRZYSKA = candidate({
  street: "ulica Świętokrzyska",
  number: "12",
  x: "21.0159823660771",
  y: "52.2375896225582",
  accuracy: "0.8125",
});
const SWIETOJERSKA = candidate({
  street: "ulica Świętojerska",
  number: "12",
  x: "21.0063075530395",
  y: "52.2510120118843",
  accuracy: "0.540541",
});
const QUERIES: Record<string, Upstream> = {
  // trafienie + słabszy kandydat (inna ulica) – bierzemy najlepszego
  "Warszawa, Świętokrzyska 12": { body: envelope([SWIETOKRZYSKA, SWIETOJERSKA]) },
  // prawdziwy przypadek: usługa podaje INNĄ ulicę z niską dokładnością – nie wolno tego zapisać
  "Warszawa, Puławska 88": {
    body: envelope([
      candidate({
        street: "ulica Bysławska",
        number: "88",
        x: "21.1234567",
        y: "52.17",
        accuracy: "0.53125",
      }),
    ]),
  },
  "Warszawa, Nieistniejąca 999": { body: envelope([]) },
  "Kraków, Floriańska 3": {
    body: envelope([
      candidate({
        street: "Floriańska",
        number: "3",
        x: "19.9394",
        y: "50.0622",
        accuracy: "1",
      }),
      candidate({
        street: "Ariańska",
        number: "3",
        x: "19.9545",
        y: "50.0658",
        accuracy: "0.652",
      }),
    ]),
  },
  // dwa równie dobre, różne miejsca – niejednoznaczne
  "Kraków, Długa 7": {
    body: envelope([
      candidate({ street: "Długa", number: "7", x: "19.9", y: "50.06", accuracy: "0.9" }),
      candidate({ street: "Długa", number: "7", x: "19.95", y: "50.08", accuracy: "0.88" }),
    ]),
  },
  // wynik bez numeru budynku (przybliżenie do ulicy) – nie jest adresem
  "Gdańsk, Długa 1": {
    body: envelope([
      candidate({ street: "Długa", number: null, x: "18.6481", y: "54.3495", accuracy: "1" }),
    ]),
  },
  // wynik spoza Polski
  "Poznań, Półwiejska 1": {
    body: envelope([
      candidate({ street: "Półwiejska", number: "1", x: "2.35", y: "48.85", accuracy: "0.95" }),
    ]),
  },
};

function cookie(res: request.Response, name: string): string | undefined {
  const h = res.headers["set-cookie"] as string[] | string | undefined;
  const all = h === undefined ? [] : Array.isArray(h) ? h : [h];
  return all.find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))?.split(";")[0];
}

async function registerAccount(local: string): Promise<string> {
  const res = await request(server(app))
    .post("/auth/register")
    .set("Origin", ORIGIN)
    .send({
      companyName: `Firma ${local} ${RUN}`,
      acceptTerms: true,
      fullName: "Ola Nowak",
      email: `${local}-${RUN}@x.pl`,
      password: PASSWORD,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return cookie(res, "cf_session") ?? "";
}

/** Klient z jednym obiektem o podanym adresie; zwraca ID obu. */
async function createSite(session: string, address: string) {
  const c = await request(server(app))
    .post("/clients")
    .set("Origin", ORIGIN)
    .set("Cookie", session)
    .send({ kind: "company", name: "Klient geokodowania" });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const clientId = (c.body as { id: string }).id;
  const s = await request(server(app))
    .post(`/clients/${clientId}/sites`)
    .set("Origin", ORIGIN)
    .set("Cookie", session)
    .send({ label: "Siedziba", address });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  return { clientId, siteId: (s.body as { id: string }).id };
}

const geocode = (session: string, clientId: string, siteId: string, a = app) =>
  request(server(a))
    .post(`/clients/${clientId}/sites/${siteId}/geocode`)
    .set("Origin", ORIGIN)
    .set("Cookie", session);

async function readSite(session: string, clientId: string, siteId: string): Promise<SiteView> {
  const res = await request(server(app))
    .get(`/clients/${clientId}`)
    .set("Origin", ORIGIN)
    .set("Cookie", session);
  const sites = (res.body as { sites: SiteView[] }).sites;
  const site = sites.find((s) => s.id === siteId);
  if (!site) throw new Error("brak obiektu w odpowiedzi");
  return site;
}

beforeAll(async () => {
  fake = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const address = url.searchParams.get("address") ?? "";
    hits.push({
      address,
      srid: url.searchParams.get("srid"),
      accuracy: url.searchParams.get("accuracy"),
    });
    const r = respond(address);
    setTimeout(() => {
      res.writeHead(r.status ?? 200, { "Content-Type": "application/json" });
      res.end(r.raw ?? JSON.stringify(r.body ?? {}));
    }, r.delayMs ?? 0);
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => fake.close(resolve)));
  const port = (fake.address() as AddressInfo).port;

  testDb = await createTestDatabase();
  cleanups.push(() => testDb.drop());
  vk = await createTestValkey();
  cleanups.push(() => vk.cleanup());
  config = {
    ...vk.config,
    POSTGRES_DB: testDb.name,
    GEOCODER_PROVIDER: "gugik-uug",
    GEOCODER_URL: `http://127.0.0.1:${String(port)}/uug`,
    GEOCODER_TIMEOUT_MS: 800,
    GEOCODE_TENANT_LIMIT_PER_HOUR: TENANT_LIMIT,
  };
  ORIGIN = config.WEB_ORIGINS[0] ?? "";
  const build = async (cfg: AppConfig) => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(cfg)],
    }).compile();
    const a = moduleRef.createNestApplication({ logger: false });
    cleanups.push(() => a.close());
    await a.init();
    return a;
  };
  app = await build(config);
  // Druga instancja – TA SAMA baza i Valkey (sesje wspólne), ale geokoder domyślnie wyłączony.
  appOff = await build({ ...config, GEOCODER_PROVIDER: "off" });
}, 90_000);

afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

beforeEach(async () => {
  hits = [];
  respond = (query) => QUERIES[query] ?? { body: envelope([]) };
  const keys = await vk.valkey.client.keys(`${config.VALKEY_KEY_PREFIX}rl:*`);
  if (keys.length) await vk.valkey.client.del(...keys);
});

describe("POST /clients/:id/sites/:siteId/geocode – wynik", () => {
  it("ustala lokalizację, zapisuje ją w obiekcie i odpytuje UUG w WGS84 z progiem dokładności", async () => {
    const session = await registerAccount("sukces");
    const { clientId, siteId } = await createSite(session, "ul. Świętokrzyska 12, 00-916 Warszawa");
    const res = await geocode(session, clientId, siteId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      id: siteId,
      latitude: 52.2375896225582,
      longitude: 21.0159823660771,
      geocodeAccuracy: 0.8125,
      geocodeSource: "gugik-uug",
    });
    expect(Number.isNaN(Date.parse((res.body as SiteView).geocodedAt ?? ""))).toBe(false);

    // Do UUG poszło zapytanie w formacie „Miejscowość, Ulica Numer” (bez „ul.”, kodu i lokalu).
    expect(hits).toEqual([
      { address: "Warszawa, Świętokrzyska 12", srid: "4326", accuracy: "0.8" },
    ]);
    // Lokalizacja jest zapisana (odczyt strony klienta).
    expect(await readSite(session, clientId, siteId)).toMatchObject({
      latitude: 52.2375896225582,
      geocodeSource: "gugik-uug",
    });
  });

  it("numer lokalu i kod pocztowy nie trafiają do zapytania (88/14 → 88)", async () => {
    const session = await registerAccount("lokal");
    const { clientId, siteId } = await createSite(session, "ul. Puławska 88/14, 02-595 Warszawa");
    await geocode(session, clientId, siteId);
    expect(hits.map((h) => h.address)).toEqual(["Warszawa, Puławska 88"]);
  });

  it("nietrafna inna ulica z niską dokładnością (Puławska → Bysławska 0,53) NIE jest zapisana", async () => {
    const session = await registerAccount("nietrafna");
    const { clientId, siteId } = await createSite(session, "ul. Puławska 88, Warszawa");
    const res = await geocode(session, clientId, siteId);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "geocode.not_found" });
    expect(await readSite(session, clientId, siteId)).toMatchObject({
      latitude: null,
      longitude: null,
      geocodeSource: null,
    });
  });

  it("brak wyniku, wynik niejednoznaczny, wynik bez numeru i spoza Polski → 404 geocode.not_found", async () => {
    const session = await registerAccount("nie-ustalono");
    for (const address of [
      "ul. Nieistniejąca 999, Warszawa", // results: null
      "ul. Długa 7, Kraków", // dwa równie dobre, różne miejsca
      "ul. Długa 1, Gdańsk", // tylko przybliżenie do ulicy (number: null)
      "ul. Półwiejska 1, Poznań", // współrzędne poza Polską
    ]) {
      const { clientId, siteId } = await createSite(session, address);
      const res = await geocode(session, clientId, siteId);
      expect(res.status, address).toBe(404);
      expect(res.body, address).toEqual({ code: "geocode.not_found" });
      expect((await readSite(session, clientId, siteId)).latitude, address).toBeNull();
    }
  });

  it("z kilku kandydatów bierze najlepszego; słabszy z innej ulicy jest ignorowany", async () => {
    const session = await registerAccount("najlepszy");
    const { clientId, siteId } = await createSite(session, "ul. Floriańska 3, Kraków");
    const res = await geocode(session, clientId, siteId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ latitude: 50.0622, longitude: 19.9394, geocodeAccuracy: 1 });
  });
});

describe("zmiana adresu obiektu a zapisana lokalizacja", () => {
  it("zmiana adresu zeruje lokalizację w całości; zmiana samej nazwy ją zostawia", async () => {
    const session = await registerAccount("reset");
    const { clientId, siteId } = await createSite(session, "ul. Świętokrzyska 12, Warszawa");
    expect((await geocode(session, clientId, siteId)).status).toBe(200);

    const patch = (body: object) =>
      request(server(app))
        .patch(`/clients/${clientId}/sites/${siteId}`)
        .set("Origin", ORIGIN)
        .set("Cookie", session)
        .send(body);

    const rename = await patch({ label: "Nowa nazwa", address: "ul. Świętokrzyska 12, Warszawa" });
    expect(rename.status, JSON.stringify(rename.body)).toBe(200);
    expect(rename.body).toMatchObject({ label: "Nowa nazwa", latitude: 52.2375896225582 });

    const moved = await patch({ label: "Nowa nazwa", address: "ul. Złota 59, Warszawa" });
    expect(moved.body).toMatchObject({
      address: "ul. Złota 59, Warszawa",
      latitude: null,
      longitude: null,
      geocodeAccuracy: null,
      geocodeSource: null,
      geocodedAt: null,
    });
  });

  it("adres zmieniony W TRAKCIE zapytania do UUG → 409, lokalizacja starego adresu nie trafia do obiektu", async () => {
    const session = await registerAccount("wyscig");
    const { clientId, siteId } = await createSite(session, "ul. Floriańska 3, Kraków");
    respond = (query) => ({ ...(QUERIES[query] ?? {}), delayMs: 500 });

    const pending = geocode(session, clientId, siteId).then((r) => r);
    await sleep(150); // zapytanie do UUG już poszło i trwa
    const edit = await request(server(app))
      .patch(`/clients/${clientId}/sites/${siteId}`)
      .set("Origin", ORIGIN)
      .set("Cookie", session)
      .send({ label: "Siedziba", address: "ul. Złota 59, Warszawa" });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);

    const res = await pending;
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "geocode.address_changed" });
    expect(await readSite(session, clientId, siteId)).toMatchObject({
      address: "ul. Złota 59, Warszawa",
      latitude: null,
      longitude: null,
    });
  });
});

describe("walidacja, wyłączenie, limity i awarie", () => {
  it("adres bez miejscowości/numeru → 422 geocode.address_incomplete, NIC nie idzie do UUG i nie zużywa limitu", async () => {
    const session = await registerAccount("niekompletny");
    for (const address of ["ul. Złota 59", "Warszawa, ul. Złota", "02-595 Warszawa"]) {
      const { clientId, siteId } = await createSite(session, address);
      const res = await geocode(session, clientId, siteId);
      expect(res.status, address).toBe(422);
      expect(res.body, address).toEqual({ code: "geocode.address_incomplete" });
    }
    expect(hits).toHaveLength(0);
    // limit nietknięty: pełne TENANT_LIMIT udanych wywołań nadal możliwe
    const { clientId, siteId } = await createSite(session, "ul. Floriańska 3, Kraków");
    for (let i = 0; i < TENANT_LIMIT; i++) {
      expect((await geocode(session, clientId, siteId)).status).toBe(200);
    }
  });

  it("geokoder wyłączony (domyślnie) → 503 geocode.disabled i żaden adres nie opuszcza aplikacji", async () => {
    const session = await registerAccount("wylaczony");
    const { clientId, siteId } = await createSite(session, "ul. Floriańska 3, Kraków");
    const res = await geocode(session, clientId, siteId, appOff);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ code: "geocode.disabled" });
    expect(hits).toHaveLength(0);
  });

  it("awarie UUG (500, nie-JSON, zła struktura, timeout) → 503 geocode.unavailable", async () => {
    const session = await registerAccount("awaria");
    const { clientId, siteId } = await createSite(session, "ul. Floriańska 3, Kraków");
    const cases: [string, Upstream][] = [
      ["500", { status: 500, body: {} }],
      ["nie-JSON", { raw: "<html>konserwacja</html>" }],
      ["zła struktura", { body: { results: { "1": { x: "21" } } } }],
      ["timeout", { ...QUERIES["Kraków, Floriańska 3"], delayMs: 1_500 }],
    ];
    for (const [label, upstream] of cases) {
      respond = () => upstream;
      const res = await geocode(session, clientId, siteId);
      expect(res.status, label).toBe(503);
      expect(res.body, label).toEqual({ code: "geocode.unavailable" });
    }
    expect((await readSite(session, clientId, siteId)).latitude).toBeNull();
  });

  it(`limit na firmę (${String(TENANT_LIMIT)}/h) → 429 z Retry-After; inna firma nie jest dotknięta`, async () => {
    const session = await registerAccount("limit");
    const { clientId, siteId } = await createSite(session, "ul. Floriańska 3, Kraków");
    for (let i = 0; i < TENANT_LIMIT; i++) {
      expect((await geocode(session, clientId, siteId)).status).toBe(200);
    }
    const over = await geocode(session, clientId, siteId);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ code: "geocode.rate_limited" });
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
    expect(hits).toHaveLength(TENANT_LIMIT);

    const other = await registerAccount("limit-inna");
    const site = await createSite(other, "ul. Floriańska 3, Kraków");
    expect((await geocode(other, site.clientId, site.siteId)).status).toBe(200);
  });

  it("obiekt innej firmy → 404, bez ruchu do UUG; zły format ID → 404; bez sesji → 401", async () => {
    const owner = await registerAccount("wlasciciel");
    const { clientId, siteId } = await createSite(owner, "ul. Floriańska 3, Kraków");
    const stranger = await registerAccount("obcy");
    const res = await geocode(stranger, clientId, siteId);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "clients.site_not_found" });
    expect(hits).toHaveLength(0);

    const bad = await geocode(owner, "nie-uuid", siteId);
    expect(bad.status).toBe(404);
    const anon = await request(server(app))
      .post(`/clients/${clientId}/sites/${siteId}/geocode`)
      .set("Origin", ORIGIN);
    expect(anon.status).toBe(401);
    expect(hits).toHaveLength(0);
  });
});

describe("GET /features", () => {
  it("geocoding: true przy włączonym dostawcy, false przy wyłączonym (domyślnie); bez sesji 401", async () => {
    const session = await registerAccount("funkcje");
    const get = (a: INestApplication, cookieValue?: string) => {
      const r = request(server(a)).get("/features").set("Origin", ORIGIN);
      return cookieValue ? r.set("Cookie", cookieValue) : r;
    };
    expect((await get(app, session)).body).toEqual({ geocoding: true });
    expect((await get(appOff, session)).body).toEqual({ geocoding: false });
    expect((await get(app)).status).toBe(401);
  });
});
