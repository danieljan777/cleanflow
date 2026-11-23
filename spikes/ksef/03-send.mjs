// Krok 3: wysyłka faktury FA(3) w sesji interaktywnej na KSeF TEST.
// Przepływ: certyfikat MF → szyfrowanie (AES-256-CBC + RSA-OAEP) → /sessions/online → wysłanie → status
// → zamknięcie sesji → numer KSeF i UPO. Wymaga wyników kroków 1 i 2 (.out/faktura.xml, .out/tokens.json).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT, load } from "./lib.mjs";
import { validateFa3 } from "./01-fa3.mjs";
import { isValidKsefNumber, sendInvoice } from "./flow.mjs";

const tokens = JSON.parse(load("tokens.json"));
const xmlPath = join(OUT, "faktura.xml");
const check = validateFa3(xmlPath);
if (!check.valid) throw new Error(`Faktura nie przechodzi XSD:\n${check.message}`);

const result = await sendInvoice({
  accessToken: tokens.accessToken.token,
  xml: readFileSync(xmlPath),
  label: "seller",
});
if (!result.ok) throw new Error(`Wysyłka nie powiodła się: ${JSON.stringify(result, null, 2)}`);

console.log(
  `numer KSeF ${result.ksefNumber}, tryb ${result.invoice.invoicingMode}, numer faktury ${result.invoice.invoiceNumber}`,
);
console.log(
  `format numeru KSeF (35 znaków, CRC-8): ${isValidKsefNumber(result.ksefNumber) ? "OK" : "BŁĄD"}`,
);
console.log(`UPO faktury: HTTP ${result.upoStatus}`);
console.log("WYSYŁKA: OK");
