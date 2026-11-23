// Krok 1: generuje przykładową fakturę FA(3) (usługa sprzątania, 23% VAT) i waliduje ją z oficjalnym XSD.
// Tożsamość testowa (NIP sprzedawcy i nabywcy) jest losowana i zapisywana w .out/identity.json.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CACHE, load, randomNip, save } from "./lib.mjs";

function identity() {
  try {
    return JSON.parse(load("identity.json"));
  } catch {
    const id = { sellerNip: randomNip(), buyerNip: randomNip() };
    save("identity.json", JSON.stringify(id, null, 2));
    return id;
  }
}

export function buildInvoiceXml({ sellerNip, buyerNip, number, issueDate, createdAt }) {
  const netto = "1000.00";
  const vat = "230.00";
  const brutto = "1230.00";
  return (
    `<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">` +
    `<Naglowek><KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza>` +
    `<WariantFormularza>3</WariantFormularza><DataWytworzeniaFa>${createdAt}</DataWytworzeniaFa>` +
    `<SystemInfo>CleanFlow spike 11e-0</SystemInfo></Naglowek>` +
    `<Podmiot1><DaneIdentyfikacyjne><NIP>${sellerNip}</NIP><Nazwa>Czysto i Sprawnie Sp. z o.o. (test)</Nazwa></DaneIdentyfikacyjne>` +
    `<Adres><KodKraju>PL</KodKraju><AdresL1>ul. Testowa 1</AdresL1><AdresL2>00-001 Warszawa</AdresL2></Adres></Podmiot1>` +
    `<Podmiot2><DaneIdentyfikacyjne><NIP>${buyerNip}</NIP><Nazwa>Biuro Przykładowe Sp. z o.o. (test)</Nazwa></DaneIdentyfikacyjne>` +
    `<Adres><KodKraju>PL</KodKraju><AdresL1>ul. Przykładowa 5</AdresL1><AdresL2>30-001 Kraków</AdresL2></Adres>` +
    `<JST>2</JST><GV>2</GV></Podmiot2>` +
    `<Fa><KodWaluty>PLN</KodWaluty><P_1>${issueDate}</P_1><P_2>${number}</P_2>` +
    `<OkresFa><P_6_Od>2026-11-01</P_6_Od><P_6_Do>2026-11-30</P_6_Do></OkresFa>` +
    `<P_13_1>${netto}</P_13_1><P_14_1>${vat}</P_14_1><P_15>${brutto}</P_15>` +
    `<Adnotacje><P_16>2</P_16><P_17>2</P_17><P_18>2</P_18><P_18A>2</P_18A>` +
    `<Zwolnienie><P_19N>1</P_19N></Zwolnienie><NoweSrodkiTransportu><P_22N>1</P_22N></NoweSrodkiTransportu>` +
    `<P_23>2</P_23><PMarzy><P_PMarzyN>1</P_PMarzyN></PMarzy></Adnotacje>` +
    `<RodzajFaktury>VAT</RodzajFaktury>` +
    `<FaWiersz><NrWierszaFa>1</NrWierszaFa><P_7>Sprzątanie biura – listopad 2026</P_7><P_8A>usł.</P_8A>` +
    `<P_8B>1</P_8B><P_9A>${netto}</P_9A><P_11>${netto}</P_11><P_12>23</P_12></FaWiersz>` +
    `<Platnosc><TerminPlatnosci><Termin>2026-12-07</Termin></TerminPlatnosci><FormaPlatnosci>6</FormaPlatnosci></Platnosc>` +
    `</Fa></Faktura>`
  );
}

export function validateFa3(xmlPath) {
  const xsd = join(CACHE, "fa3", "schemat_FA3.xsd");
  if (!existsSync(xsd)) throw new Error("Brak schematu: uruchom najpierw node 00-fetch.mjs");
  try {
    execFileSync("xmllint", ["--noout", "--nonet", "--schema", xsd, xmlPath], { stdio: "pipe" });
    return { valid: true, message: "" };
  } catch (error) {
    return { valid: false, message: String(error.stderr ?? error.message) };
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { sellerNip, buyerNip } = identity();
  const now = new Date();
  const xml = buildInvoiceXml({
    sellerNip,
    buyerNip,
    number: `FV/2026/11/${String(Math.floor(Math.random() * 900) + 100)}`,
    issueDate: now.toISOString().slice(0, 10),
    createdAt: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  });
  const path = save("faktura.xml", xml);
  const result = validateFa3(path);
  console.log(`NIP sprzedawcy ${sellerNip}, nabywcy ${buyerNip}`);
  console.log(result.valid ? "WALIDACJA XSD: OK" : `WALIDACJA XSD: BŁĄD\n${result.message}`);
  process.exitCode = result.valid ? 0 : 1;
}
