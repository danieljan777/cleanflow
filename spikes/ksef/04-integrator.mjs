// Krok 4: model SaaS/integratora. Czy CleanFlow (NIP B) może wystawiać faktury w imieniu firmy (NIP A)?
// 1) B loguje się w kontekście A BEZ uprawnienia – oczekujemy odmowy.
// 2) A (właściciel) nadaje B uprawnienie InvoiceWrite przez POST /permissions/entities/grants.
// 3) B loguje się w kontekście A i wysyła fakturę sprzedawcy A – oczekujemy sukcesu.
// 4) B wysyła fakturę z innym NIP-em sprzedawcy niż kontekst – oczekujemy odrzucenia.
import { api, createSelfSignedPersonCert, expectOk, load, randomNip, save, sleep } from "./lib.mjs";
import { buildInvoiceXml } from "./01-fa3.mjs";
import { authenticate, isValidKsefNumber, sendInvoice } from "./flow.mjs";

const identity = JSON.parse(load("identity.json"));
const nipA = identity.sellerNip;
identity.integratorNip ??= randomNip();
save("identity.json", JSON.stringify(identity, null, 2));
const nipB = identity.integratorNip;
console.log(`A (firma sprzątająca) ${nipA}, B (integrator CleanFlow) ${nipB}`);

const certA = { keyPem: load("seller-key.pem"), certPem: load("seller-cert.pem") };
const certB = createSelfSignedPersonCert(nipB, "integrator");

const short = (r) => `${r.stage} HTTP/kod ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`;

// 1) bez uprawnienia
const before = await authenticate({ contextNip: nipA, ...certB, label: "integrator-before" });
console.log(
  `\n[1] B w kontekście A bez uprawnienia: ${before.ok ? "WBREW OCZEKIWANIOM zalogowany" : `odmowa (${short(before)})`}`,
);

// 2) A nadaje uprawnienie
const authA = await authenticate({ contextNip: nipA, ...certA, label: "seller-grant" });
if (!authA.ok) throw new Error(`A nie może się zalogować: ${short(authA)}`);
const grant = await api("POST", "/permissions/entities/grants", {
  token: authA.tokens.accessToken.token,
  json: {
    subjectIdentifier: { type: "Nip", value: nipB },
    permissions: [{ type: "InvoiceWrite", canDelegate: false }],
    description: "CleanFlow – wystawianie faktur w imieniu firmy (test)",
    subjectDetails: { fullName: "CleanFlow Test Sp. z o.o." },
  },
});
console.log(
  `\n[2] nadanie InvoiceWrite: HTTP ${grant.status} ${grant.ok ? "" : JSON.stringify(grant.data)}`,
);
if (!grant.ok) throw new Error("Nadanie uprawnienia nie powiodło się");
for (let i = 0; i < 20; i++) {
  const op = expectOk(
    "GET /permissions/operations/{ref}",
    await api("GET", `/permissions/operations/${grant.data.referenceNumber}`, {
      token: authA.tokens.accessToken.token,
    }),
  );
  console.log(`    operacja: ${op.status.code} ${op.status.description}`, op.status.details ?? "");
  if (op.status.code !== 100) break;
  await sleep(1500);
}

// 3) B po nadaniu uprawnienia
const after = await authenticate({ contextNip: nipA, ...certB, label: "integrator-after" });
console.log(
  `\n[3] B w kontekście A po nadaniu: ${after.ok ? "zalogowany" : `odmowa (${short(after)})`}`,
);
if (!after.ok) throw new Error("Brak logowania po nadaniu uprawnienia");

const now = new Date();
const stamp = () => `FV/2026/11/${String(Math.floor(Math.random() * 900) + 100)}`;
const xmlOk = Buffer.from(
  buildInvoiceXml({
    sellerNip: nipA,
    buyerNip: identity.buyerNip,
    number: stamp(),
    issueDate: now.toISOString().slice(0, 10),
    createdAt: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  }),
);
const sentByB = await sendInvoice({
  accessToken: after.tokens.accessToken.token,
  xml: xmlOk,
  label: "integrator",
});
console.log(
  sentByB.ok
    ? `    faktura A wystawiona przez B: ${sentByB.ksefNumber} (numer poprawny: ${isValidKsefNumber(sentByB.ksefNumber)})`
    : `    wysyłka odrzucona (${short(sentByB)})`,
);

// 4) sprzedawca inny niż kontekst
const nipC = randomNip();
const xmlWrongSeller = Buffer.from(
  buildInvoiceXml({
    sellerNip: nipC,
    buyerNip: identity.buyerNip,
    number: stamp(),
    issueDate: now.toISOString().slice(0, 10),
    createdAt: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  }),
);
const wrong = await sendInvoice({
  accessToken: after.tokens.accessToken.token,
  xml: xmlWrongSeller,
  label: "integrator-wrong",
});
console.log(
  `\n[4] faktura z cudzym NIP sprzedawcy (${nipC}): ${wrong.ok ? "WBREW OCZEKIWANIOM przyjęta" : `odrzucona (${short(wrong)})`}`,
);
