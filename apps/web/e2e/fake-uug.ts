/**
 * Fałszywy geokoder GUGiK UUG dla testów w przeglądarce (krok 10b). Testy e2e NIE MOGĄ wołać
 * prawdziwej usługi (brak opublikowanych limitów i warunków użycia, adresy to dane osobowe). Kształt
 * odpowiedzi jak w prawdziwych zapytaniach (22–23.11.2026): `results` to obiekt „1”, „2”… albo `null`;
 * współrzędne i dokładność to TEKSTY. Uruchamiany z e2e/start-api.ts (Node 24 wykonuje TypeScript
 * bez kompilacji – bez enumów).
 */
import { createServer, type Server } from "node:http";

/** Adresy obiektów użyte w testach i ich zachowanie w fałszywym UUG (po parserze: „Miejscowość, Ulica Numer”). */
export const UUG_ADDRESSES = {
  /** → „Warszawa, Świętokrzyska 12”: trafienie z dokładnością 0,8125. */
  found: "ul. Świętokrzyska 12, 00-916 Warszawa",
  /** → „Warszawa, Puławska 88”: usługa podaje INNĄ ulicę z dokładnością 0,53 – nie wolno zapisać. */
  inaccurate: "ul. Puławska 88, Warszawa",
  /** → „Gdynia, Awaryjna 1”: usługa odpowiada błędem 500. */
  failing: "ul. Awaryjna 1, Gdynia",
  /** Parser nie ustali miejscowości – zapytanie w ogóle nie dochodzi do usługi. */
  incomplete: "ul. Złota 59",
  /** Poprawny format, ale usługa nie zna adresu (`results: null`). */
  unknown: "ul. Nieistniejąca 999, Warszawa",
} as const;

export const UUG_FOUND = {
  latitude: 52.2375896225582,
  longitude: 21.0159823660771,
  accuracy: 0.8125,
} as const;

const candidate = (c: {
  street: string;
  number: string;
  x: string;
  y: string;
  accuracy: string;
}) => ({
  city: "Warszawa",
  citypart: null,
  teryt: "146501",
  ...c,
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

function respond(address: string): { status: number; body: unknown } {
  if (address === "Warszawa, Świętokrzyska 12") {
    return {
      status: 200,
      body: envelope([
        candidate({
          street: "ulica Świętokrzyska",
          number: "12",
          x: String(UUG_FOUND.longitude),
          y: String(UUG_FOUND.latitude),
          accuracy: String(UUG_FOUND.accuracy),
        }),
        candidate({
          street: "ulica Świętojerska",
          number: "12",
          x: "21.0063075530395",
          y: "52.2510120118843",
          accuracy: "0.540541",
        }),
      ]),
    };
  }
  if (address === "Warszawa, Puławska 88") {
    return {
      status: 200,
      body: envelope([
        candidate({
          street: "ulica Bysławska",
          number: "88",
          x: "21.1234567",
          y: "52.17",
          accuracy: "0.53125",
        }),
      ]),
    };
  }
  if (address === "Gdynia, Awaryjna 1") return { status: 500, body: { error: "awaria" } };
  return { status: 200, body: envelope([]) };
}

export function startFakeUug(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    const address = new URL(req.url ?? "/", "http://fake").searchParams.get("address") ?? "";
    const r = respond(address);
    res.writeHead(r.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(r.body));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve(server);
    });
  });
}
