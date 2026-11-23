// Krok 6 (kontrola negatywna): dowodzi, że KSeF naprawdę weryfikuje nasz podpis XAdES, a sukces kroku 2
// nie jest przypadkowy. Podpisany AuthTokenRequest modyfikujemy po podpisaniu i oczekujemy odmowy.
import { api, expectOk, load, randomNip, signXadesEnveloped, sleep } from "./lib.mjs";

const { sellerNip } = JSON.parse(load("identity.json"));
const keyPem = load("seller-key.pem");
const certPem = load("seller-cert.pem");

async function submit(label, mutate) {
  const challenge = expectOk("POST /auth/challenge", await api("POST", "/auth/challenge"));
  const unsigned =
    `<AuthTokenRequest xmlns="http://ksef.mf.gov.pl/auth/token/2.1"><Challenge>${challenge.challenge}</Challenge>` +
    `<ContextIdentifier><Nip>${sellerNip}</Nip></ContextIdentifier>` +
    `<SubjectIdentifierType>certificateSubject</SubjectIdentifierType></AuthTokenRequest>`;
  const signed = mutate(signXadesEnveloped(unsigned, keyPem, certPem));
  const init = await api("POST", "/auth/xades-signature", {
    body: signed,
    contentType: "application/xml",
  });
  if (!init.ok) {
    console.log(
      `${label}: odrzucone od razu, HTTP ${init.status} ${JSON.stringify(init.data).slice(0, 200)}`,
    );
    return;
  }
  const token = init.data.authenticationToken.token;
  for (let i = 0; i < 15; i++) {
    const st = expectOk(
      "GET /auth/{ref}",
      await api("GET", `/auth/${init.data.referenceNumber}`, { token }),
    );
    if (st.status.code !== 100) {
      console.log(
        `${label}: status ${st.status.code} „${st.status.description}” ${JSON.stringify(st.status.details ?? [])}`,
      );
      return;
    }
    await sleep(1000);
  }
  console.log(`${label}: brak rozstrzygnięcia`);
}

await submit("bez zmian (kontrola pozytywna)", (x) => x);
await submit("zmieniony NIP kontekstu po podpisaniu", (x) =>
  x.replace(`<Nip>${sellerNip}</Nip>`, `<Nip>${randomNip()}</Nip>`),
);
await submit("zmieniona wartość podpisu", (x) =>
  x.replace(/<ds:SignatureValue>(.)/, (_, c) => `<ds:SignatureValue>${c === "A" ? "B" : "A"}`),
);
