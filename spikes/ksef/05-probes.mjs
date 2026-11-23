// Krok 5: sondy zachowania KSeF TEST ważne dla projektu modułu faktur.
//  a) duplikat: ten sam XML wysłany drugi raz,
//  b) P_15 niezgodne z sumą netto + VAT,
//  c) kwota VAT różniąca się o 1 grosz od 23% netto (czy KSeF kontroluje arytmetykę/zaokrąglenia).
// Wynik: statusy z KSeF (kod i opis) – bez zgadywania, co system waliduje.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUT, load } from "./lib.mjs";
import { buildInvoiceXml } from "./01-fa3.mjs";
import { authenticate, sendInvoice } from "./flow.mjs";

const identity = JSON.parse(load("identity.json"));
const auth = await authenticate({
  contextNip: identity.sellerNip,
  keyPem: load("seller-key.pem"),
  certPem: load("seller-cert.pem"),
  label: "probe",
});
if (!auth.ok) throw new Error(`Logowanie nie powiodło się: ${JSON.stringify(auth)}`);
const token = auth.tokens.accessToken.token;

const describe = (label, r) => {
  const st = r.body?.status ?? r.invoice?.status;
  console.log(
    r.ok
      ? `${label}: PRZYJĘTA, ${r.ksefNumber}`
      : `${label}: odrzucona ${st ? `${st.code} „${st.description}” ${JSON.stringify(st.details ?? [])}` : JSON.stringify(r.body)}`,
  );
};

const now = new Date();
const base = {
  sellerNip: identity.sellerNip,
  buyerNip: identity.buyerNip,
  issueDate: now.toISOString().slice(0, 10),
  createdAt: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
};
const number = () => `FV/2026/11/${String(Math.floor(Math.random() * 9000) + 1000)}`;

// a) duplikat
const original = readFileSync(join(OUT, "faktura.xml"));
describe(
  "a) duplikat (ten sam plik, ten sam numer)",
  await sendInvoice({ accessToken: token, xml: original, label: "probe-dup" }),
);

// b) P_15 niezgodne
const wrongTotal = Buffer.from(
  buildInvoiceXml({ ...base, number: number() }).replace(
    "<P_15>1230.00</P_15>",
    "<P_15>1229.00</P_15>",
  ),
);
describe(
  "b) P_15 = 1229.00 przy netto 1000.00 + VAT 230.00",
  await sendInvoice({ accessToken: token, xml: wrongTotal, label: "probe-total" }),
);

// c) VAT o 1 grosz
const wrongVat = Buffer.from(
  buildInvoiceXml({ ...base, number: number() })
    .replace("<P_14_1>230.00</P_14_1>", "<P_14_1>230.01</P_14_1>")
    .replace("<P_15>1230.00</P_15>", "<P_15>1230.01</P_15>"),
);
describe(
  "c) VAT 230.01 zamiast 230.00 (spójne P_15)",
  await sendInvoice({ accessToken: token, xml: wrongVat, label: "probe-vat" }),
);
