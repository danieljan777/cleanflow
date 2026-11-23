// Wspólne narzędzia spike'a KSeF (krok 11e-0). Bez zależności zewnętrznych: node:crypto + openssl + xmllint.
// WAŻNE: spike działa WYŁĄCZNIE na środowisku TEST (certyfikat self-signed, losowe NIP-y). Nie jest kodem produkcyjnym.
import { execFileSync } from "node:child_process";
import {
  X509Certificate,
  constants,
  createCipheriv,
  createHash,
  createSign,
  publicEncrypt,
  randomBytes,
  randomInt,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const BASE = process.env.KSEF_BASE ?? "https://api-test.ksef.mf.gov.pl/v2";
if (!BASE.startsWith("https://api-test.ksef.mf.gov.pl/")) {
  throw new Error(
    `Spike działa tylko na środowisku TEST (api-test.ksef.mf.gov.pl), a KSEF_BASE=${BASE}`,
  );
}

/** Pobrane schematy i dokumentacja (ignorowane przez git). */
export const CACHE = join(here, ".cache");
/** Wyniki przebiegu: klucze testowe, tokeny, XML-e (ignorowane przez git). */
export const OUT = join(here, ".out");

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function save(name, content) {
  ensureDir(OUT);
  const path = join(OUT, name);
  writeFileSync(path, content);
  return path;
}

export function load(name) {
  const path = join(OUT, name);
  if (!existsSync(path)) throw new Error(`Brak pliku ${path}: uruchom wcześniejszy krok.`);
  return readFileSync(path, "utf8");
}

export const sha256b64 = (buf) => createHash("sha256").update(buf).digest("base64");

/** Losowy NIP o poprawnej sumie kontrolnej i zgodny ze wzorcem z XSD KSeF. */
export function randomNip() {
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  for (;;) {
    const digits = [randomInt(1, 10), ...Array.from({ length: 8 }, () => randomInt(0, 10))];
    const control = digits.reduce((sum, d, i) => sum + d * weights[i], 0) % 11;
    if (control === 10) continue;
    const nip = [...digits, control].join("");
    if (/^[1-9]((\d[1-9])|([1-9]\d))\d{7}$/.test(nip)) return nip;
  }
}

/** Wywołanie API KSeF z prostym ponawianiem po 429. */
export async function api(method, path, { token, json, body, contentType, headers } = {}) {
  for (let attempt = 0; ; attempt++) {
    const h = { ...(headers ?? {}) };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload = body;
    if (json !== undefined) {
      h["Content-Type"] = "application/json";
      payload = JSON.stringify(json);
    } else if (contentType) {
      h["Content-Type"] = contentType;
    }
    let res;
    try {
      res = await fetch(BASE + path, { method, headers: h, body: payload });
    } catch (error) {
      // Przejściowe błędy sieci (np. timeout połączenia) – ponawiamy kilka razy.
      if (attempt < 3) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw error;
    }
    const text = await res.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* odpowiedź nie jest JSON-em (np. XML UPO) */
    }
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? "2");
      await sleep((Number.isFinite(wait) ? wait : 2) * 1000);
      continue;
    }
    return { status: res.status, ok: res.ok, data, headers: res.headers };
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function expectOk(label, res) {
  if (!res.ok) {
    throw new Error(`${label}: HTTP ${res.status}\n${JSON.stringify(res.data, null, 2)}`);
  }
  return res.data;
}

/** Kanonikalizacja Exclusive C14N (bez komentarzy) przez xmllint. Wejście: fragment XML bez deklaracji. */
export function c14n(xml) {
  return execFileSync("xmllint", ["--exc-c14n", "-"], { input: xml });
}

/** Certyfikat self-signed „osoby fizycznej” z NIP w serialNumber (TINPL-<nip>), tylko na TEST. */
export function createSelfSignedPersonCert(nip, prefix = "cert") {
  ensureDir(OUT);
  const keyPath = join(OUT, `${prefix}-key.pem`);
  const certPath = join(OUT, `${prefix}-cert.pem`);
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-sha256",
      "-days",
      "30",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-subj",
      `/C=PL/GN=Jan/SN=Kowalski/serialNumber=TINPL-${nip}/CN=Jan Kowalski`,
      "-addext",
      "keyUsage=critical,nonRepudiation",
    ],
    { stdio: "pipe" },
  );
  return { keyPem: readFileSync(keyPath, "utf8"), certPem: readFileSync(certPath, "utf8") };
}

const DS = "http://www.w3.org/2000/09/xmldsig#";
const XADES = "http://uri.etsi.org/01903/v1.3.2#";
const C14N_ALG = "http://www.w3.org/2001/10/xml-exc-c14n#";
const SHA256_ALG = "http://www.w3.org/2001/04/xmlenc#sha256";

const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Podpis XAdES-BES (enveloped, RSA-SHA256, Exclusive C14N) dokumentu bez deklaracji XML.
 * Podpis jest ostatnim dzieckiem elementu głównego.
 */
export function signXadesEnveloped(unsignedXml, keyPem, certPem) {
  const cert = new X509Certificate(certPem);
  const issuer = execFileSync("openssl", ["x509", "-noout", "-issuer", "-nameopt", "RFC2253"], {
    input: certPem,
    encoding: "utf8",
  })
    .trim()
    .replace(/^issuer=\s*/, "");
  const serialDecimal = BigInt(`0x${cert.serialNumber}`).toString();
  const signingTime = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  const signedProperties =
    `<xades:SignedProperties xmlns:xades="${XADES}" xmlns:ds="${DS}" Id="SignedProps-1">` +
    `<xades:SignedSignatureProperties><xades:SigningTime>${signingTime}</xades:SigningTime>` +
    `<xades:SigningCertificate><xades:Cert><xades:CertDigest>` +
    `<ds:DigestMethod Algorithm="${SHA256_ALG}"/><ds:DigestValue>${sha256b64(cert.raw)}</ds:DigestValue>` +
    `</xades:CertDigest><xades:IssuerSerial><ds:X509IssuerName>${escapeXml(issuer)}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${serialDecimal}</ds:X509SerialNumber></xades:IssuerSerial></xades:Cert>` +
    `</xades:SigningCertificate></xades:SignedSignatureProperties></xades:SignedProperties>`;

  const signedInfo =
    `<ds:SignedInfo xmlns:ds="${DS}"><ds:CanonicalizationMethod Algorithm="${C14N_ALG}"/>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>` +
    `<ds:Reference Id="Reference-Doc" URI=""><ds:Transforms>` +
    `<ds:Transform Algorithm="${DS}enveloped-signature"/><ds:Transform Algorithm="${C14N_ALG}"/></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="${SHA256_ALG}"/><ds:DigestValue>${sha256b64(c14n(unsignedXml))}</ds:DigestValue></ds:Reference>` +
    `<ds:Reference Type="http://uri.etsi.org/01903#SignedProperties" URI="#SignedProps-1"><ds:Transforms>` +
    `<ds:Transform Algorithm="${C14N_ALG}"/></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="${SHA256_ALG}"/><ds:DigestValue>${sha256b64(c14n(signedProperties))}</ds:DigestValue></ds:Reference>` +
    `</ds:SignedInfo>`;

  const signatureValue = createSign("RSA-SHA256").update(c14n(signedInfo)).sign(keyPem, "base64");

  const signature =
    `<ds:Signature xmlns:ds="${DS}" Id="Signature-1">${signedInfo}` +
    `<ds:SignatureValue>${signatureValue}</ds:SignatureValue>` +
    `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${cert.raw.toString("base64")}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>` +
    `<ds:Object><xades:QualifyingProperties xmlns:xades="${XADES}" Target="#Signature-1">${signedProperties}</xades:QualifyingProperties></ds:Object>` +
    `</ds:Signature>`;

  const closing = unsignedXml.lastIndexOf("</");
  return unsignedXml.slice(0, closing) + signature + unsignedXml.slice(closing);
}

/** Szyfrowanie faktury: AES-256-CBC (PKCS#7), klucz AES szyfrowany RSA-OAEP (SHA-256) kluczem publicznym MF. */
export function encryptInvoice(xmlBytes, mfCertBase64) {
  const aesKey = randomBytes(32);
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", aesKey, iv);
  const encrypted = Buffer.concat([cipher.update(xmlBytes), cipher.final()]);
  const mfCert = new X509Certificate(Buffer.from(mfCertBase64, "base64"));
  const encryptedKey = publicEncrypt(
    { key: mfCert.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    aesKey,
  );
  return { encrypted, iv, encryptedKey };
}
