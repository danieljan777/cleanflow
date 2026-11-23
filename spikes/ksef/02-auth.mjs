// Krok 2: uwierzytelnienie na KSeF TEST podpisem XAdES z certyfikatu self-signed (NIP losowy, z identity.json).
// Przepływ: challenge → AuthTokenRequest → podpis XAdES → /auth/xades-signature → status → /auth/token/redeem.
import { createSelfSignedPersonCert, load, save } from "./lib.mjs";
import { authenticate } from "./flow.mjs";

const { sellerNip: nip } = JSON.parse(load("identity.json"));
console.log(`Kontekst: NIP ${nip}`);

const { keyPem, certPem } = createSelfSignedPersonCert(nip, "seller");

const result = await authenticate({ contextNip: nip, keyPem, certPem, label: "seller" });
if (!result.ok) {
  throw new Error(`Uwierzytelnienie nie powiodło się: ${JSON.stringify(result, null, 2)}`);
}
save("tokens.json", JSON.stringify(result.tokens, null, 2));
console.log(
  `accessToken ważny do ${result.tokens.accessToken.validUntil}, refreshToken do ${result.tokens.refreshToken.validUntil}`,
);
console.log("AUTORYZACJA: OK (tokeny zapisane w .out/tokens.json)");
