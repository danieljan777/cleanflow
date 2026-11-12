import { type NextRequest, NextResponse } from "next/server";
import { buildCsp, createNonce } from "./lib/csp";
import { isPublicPath, loginUrl, SESSION_COOKIES } from "./lib/routes";

/**
 * Proxy (dawniej „middleware”) – przed każdą stroną:
 * 1. ochrona stron: brak ciasteczka sesji → przekierowanie do logowania (szybko, bez pytania
 *    API). Ważność sesji sprawdza dopiero układ aplikacji przez GET /auth/me.
 * 2. CSP z nowym nonce (trafia też do nagłówków żądania – Next.js dokleja go do skryptów).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (!isPublicPath(pathname) && !SESSION_COOKIES.some((n) => request.cookies.has(n))) {
    return NextResponse.redirect(new URL(loginUrl(pathname + search), request.url));
  }

  const nonce = createNonce();
  const csp = buildCsp(nonce, process.env.NODE_ENV === "development");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  // Układ aplikacji potrzebuje ścieżki, by po wygaśnięciu sesji wrócić na tę samą stronę.
  requestHeaders.set("x-pathname", pathname + search);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Bez /api (JSON z API), plików statycznych, ikony i prefetchu linków.
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.svg).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
