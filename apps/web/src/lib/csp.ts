/**
 * Content-Security-Policy: przeglądarka wykona wyłącznie skrypty z naszego serwera, oznaczone
 * jednorazowym `nonce` z bieżącej odpowiedzi. Wstrzyknięty skrypt (XSS) nie zna nonce → nie ruszy.
 * Żadnych zewnętrznych źródeł: fonty, obrazy i style tylko z własnej domeny.
 */
export function buildCsp(nonce: string, isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    // 'strict-dynamic': skrypty doładowane przez zaufany skrypt (podział kodu Next.js) też działają.
    // 'unsafe-eval' TYLKO w trybie deweloperskim (React używa eval do czytelnych błędów).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // W dev narzędzia Next.js (nakładka błędów) wstrzykują style – tylko tam 'unsafe-inline'.
    // BEZ nonce: przeglądarka ignoruje 'unsafe-inline', gdy w dyrektywie jest nonce.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    // fetch/XHR tylko do własnej domeny (API przez /api/*); w dev także HMR przez WebSocket.
    `connect-src 'self'${isDev ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (!isDev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** 16 losowych bajtów w base64 – nowy nonce dla każdej odpowiedzi. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
