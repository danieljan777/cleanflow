// Przepływy KSeF TEST używane przez kolejne kroki spike'a: uwierzytelnienie XAdES i wysyłka faktury.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  CACHE,
  OUT,
  api,
  encryptInvoice,
  expectOk,
  save,
  sha256b64,
  signXadesEnveloped,
  sleep,
} from "./lib.mjs";

/** CRC-8 (wielomian 0x07, wartość początkowa 0x00) z dokumentu `faktury/numer-ksef.md`. */
export function crc8(text) {
  let crc = 0;
  for (const byte of Buffer.from(text, "ascii")) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc.toString(16).toUpperCase().padStart(2, "0");
}

export function isValidKsefNumber(n) {
  return (
    n.length === 35 &&
    /^\d{10}-\d{8}-[0-9A-F]{12}-[0-9A-F]{2}$/.test(n) &&
    crc8(n.slice(0, 32)) === n.slice(33)
  );
}

/**
 * Uwierzytelnia certyfikatem (key/cert PEM) w kontekście `contextNip`.
 * Zwraca { ok: true, tokens } albo { ok: false, stage, status, body } – porażka nie rzuca wyjątku,
 * bo część kroków spike'a sprawdza celowo odmowę.
 */
export async function authenticate({ contextNip, keyPem, certPem, label = "auth" }) {
  const challenge = expectOk("POST /auth/challenge", await api("POST", "/auth/challenge"));
  const unsigned =
    `<AuthTokenRequest xmlns="http://ksef.mf.gov.pl/auth/token/2.1">` +
    `<Challenge>${challenge.challenge}</Challenge>` +
    `<ContextIdentifier><Nip>${contextNip}</Nip></ContextIdentifier>` +
    `<SubjectIdentifierType>certificateSubject</SubjectIdentifierType></AuthTokenRequest>`;
  const unsignedPath = save(`${label}-request-unsigned.xml`, unsigned);
  execFileSync(
    "xmllint",
    ["--noout", "--nonet", "--schema", join(CACHE, "auth", "schemat_auth_v2-1.xsd"), unsignedPath],
    {
      stdio: "pipe",
    },
  );
  const signed = signXadesEnveloped(unsigned, keyPem, certPem);
  save(`${label}-request-signed.xml`, signed);

  const init = await api("POST", "/auth/xades-signature", {
    body: signed,
    contentType: "application/xml",
  });
  if (!init.ok)
    return { ok: false, stage: "xades-signature", status: init.status, body: init.data };
  const authToken = init.data.authenticationToken.token;

  let status;
  for (let i = 0; i < 20; i++) {
    const res = await api("GET", `/auth/${init.data.referenceNumber}`, { token: authToken });
    if (!res.ok) return { ok: false, stage: "status", status: res.status, body: res.data };
    status = res.data;
    if (status.status.code !== 100) break;
    await sleep(1500);
  }
  if (status?.status.code !== 200)
    return { ok: false, stage: "status", status: status?.status.code, body: status };

  const redeem = await api("POST", "/auth/token/redeem", { token: authToken });
  if (!redeem.ok) return { ok: false, stage: "redeem", status: redeem.status, body: redeem.data };
  return { ok: true, tokens: redeem.data };
}

/** Wysyła jedną fakturę w sesji interaktywnej, zamyka sesję i pobiera numer KSeF oraz UPO. */
export async function sendInvoice({ accessToken, xml, label = "send" }) {
  const certs = expectOk(
    "GET /security/public-key-certificates",
    await api("GET", "/security/public-key-certificates"),
  );
  const now = Date.now();
  const mf = certs
    .filter(
      (c) =>
        c.usage.includes("SymmetricKeyEncryption") &&
        Date.parse(c.validFrom) <= now &&
        now <= Date.parse(c.validTo),
    )
    .sort((a, b) => Date.parse(b.validFrom) - Date.parse(a.validFrom))[0];
  if (!mf) throw new Error("Brak ważnego certyfikatu SymmetricKeyEncryption");

  const { encrypted, iv, encryptedKey } = encryptInvoice(xml, mf.certificate);
  const session = expectOk(
    "POST /sessions/online",
    await api("POST", "/sessions/online", {
      token: accessToken,
      json: {
        formCode: { systemCode: "FA (3)", schemaVersion: "1-0E", value: "FA" },
        encryption: {
          encryptedSymmetricKey: encryptedKey.toString("base64"),
          initializationVector: iv.toString("base64"),
          publicKeyId: mf.publicKeyId,
        },
      },
    }),
  );
  const sent = await api("POST", `/sessions/online/${session.referenceNumber}/invoices`, {
    token: accessToken,
    json: {
      invoiceHash: sha256b64(xml),
      invoiceSize: xml.length,
      encryptedInvoiceHash: sha256b64(encrypted),
      encryptedInvoiceSize: encrypted.length,
      encryptedInvoiceContent: encrypted.toString("base64"),
    },
  });
  if (!sent.ok) return { ok: false, stage: "send", status: sent.status, body: sent.data, session };

  let invoice;
  for (let i = 0; i < 30; i++) {
    invoice = expectOk(
      "GET …/invoices/{ref}",
      await api(
        "GET",
        `/sessions/${session.referenceNumber}/invoices/${sent.data.referenceNumber}`,
        { token: accessToken },
      ),
    );
    if (invoice.status.code !== 100 && invoice.status.code !== 150) break;
    await sleep(2000);
  }
  save(`${label}-invoice-status.json`, JSON.stringify(invoice, null, 2));
  expectOk(
    "POST …/close",
    await api("POST", `/sessions/online/${session.referenceNumber}/close`, { token: accessToken }),
  );
  if (invoice.status.code !== 200)
    return { ok: false, stage: "processing", status: invoice.status.code, body: invoice, session };

  const upo = await api(
    "GET",
    `/sessions/${session.referenceNumber}/invoices/ksef/${invoice.ksefNumber}/upo`,
    {
      token: accessToken,
    },
  );
  if (upo.ok)
    save(`${label}-upo.xml`, typeof upo.data === "string" ? upo.data : JSON.stringify(upo.data));
  return {
    ok: true,
    session,
    invoice,
    ksefNumber: invoice.ksefNumber,
    upoStatus: upo.status,
    outDir: OUT,
  };
}
