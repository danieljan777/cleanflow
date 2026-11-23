/**
 * Fałszywy rejestr podatników VAT (MF) dla testów w przeglądarce. Testy e2e NIE MOGĄ wołać
 * prawdziwego MF: jego limit to 100 zapytań dziennie, a cudza usługa nie powinna decydować o
 * wyniku naszego CI. Kształt odpowiedzi jak w specyfikacji 1.6.2; „brak w rejestrze” to – jak na
 * środowisku testowym MF – HTTP 200 z `subject: null`.
 *
 * Celowo BRAK scenariusza limitu (429): bezpiecznik API („do północy nie pytaj MF po odmowie”)
 * jest globalny dla procesu, więc jeden taki test blokowałby wszystkie pozostałe w tym przebiegu.
 * Limity pokrywają testy API (apps/api/test/registry.e2e.test.ts).
 *
 * Uruchamiany z e2e/start-api.ts (Node 24 wykonuje TypeScript bez kompilacji – bez enumów).
 */
import { createServer, type Server } from "node:http";

/** NIP-y z poprawną sumą kontrolną i ich zachowanie w fałszywym rejestrze. */
export const MF_NIPS = {
  /** Czynny podatnik, oba adresy różne. */
  active: "5252248481",
  /** „Niezarejestrowany”, oba adresy takie same (panel pokazuje jeden). */
  unregistered: "5260250995",
  /** Rejestr odpowiada błędem 500. */
  failing: "5213000009",
  /** Poprawny NIP, którego rejestr nie zna (200 z `subject: null`). */
  unknown: "5272000005",
} as const;

export const MF_ACTIVE = {
  name: "BIURO RACHUNKOWE KALINA SP. Z O.O.",
  regon: "123456785",
  krs: "0000123456",
  residenceAddress: "ul. Marszałkowska 12, 00-001 Warszawa",
  workingAddress: "al. Jerozolimskie 100, 00-002 Warszawa",
} as const;

export const MF_UNREGISTERED = {
  name: "ZAPOMNIANA FIRMA SP. Z O.O.",
  address: "ul. Złota 1, 00-003 Warszawa",
} as const;

const envelope = (subject: unknown) => ({
  result: { subject, requestDateTime: "22-11-2026 12:00:00", requestId: "e2e-fake" },
});

function respond(nip: string): { status: number; body: unknown } {
  if (nip === MF_NIPS.active) {
    return {
      status: 200,
      body: envelope({
        name: MF_ACTIVE.name,
        nip,
        statusVat: "Czynny",
        regon: MF_ACTIVE.regon,
        krs: MF_ACTIVE.krs,
        residenceAddress: MF_ACTIVE.residenceAddress,
        workingAddress: MF_ACTIVE.workingAddress,
        // Dane, które aplikacja ma ignorować (minimalizacja RODO):
        pesel: "44051401359",
        representatives: [{ firstName: "Jan", lastName: "Kowalski", pesel: "44051401359" }],
        accountNumbers: ["61109010140000071219812874"],
      }),
    };
  }
  if (nip === MF_NIPS.unregistered) {
    return {
      status: 200,
      body: envelope({
        name: MF_UNREGISTERED.name,
        nip,
        statusVat: "Niezarejestrowany",
        regon: null,
        krs: null,
        residenceAddress: MF_UNREGISTERED.address,
        workingAddress: MF_UNREGISTERED.address,
      }),
    };
  }
  if (nip === MF_NIPS.failing) return { status: 500, body: { message: "Błąd", code: "WL-500" } };
  return { status: 200, body: envelope(null) };
}

export function startFakeMf(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    const nip = new URL(req.url ?? "/", "http://fake").pathname.split("/").pop() ?? "";
    const r = respond(nip);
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
