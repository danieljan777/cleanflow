import { type NextRequest, NextResponse } from "next/server";
import { buildCsp, createNonce } from "./lib/csp";

/**
 * Proxy (dawniej „middleware”) – uruchamiany przed każdą stroną: nowy nonce i nagłówek CSP.
 * Nonce trafia też do nagłówków ŻĄDANIA – Next.js odczytuje go i dokleja do swoich skryptów.
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  const csp = buildCsp(nonce, process.env.NODE_ENV === "development");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Bez /api (JSON z API), plików statycznych i prefetchu linków.
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
