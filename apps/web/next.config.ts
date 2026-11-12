import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/**
 * Adres API widziany z serwera Next.js. Przeglądarka NIE łączy się z API bezpośrednio –
 * wszystko idzie przez `/api/*` tej aplikacji (jedno źródło: ciasteczka i Origin „u siebie”,
 * bez CORS). Uwaga: rewrites są ustalane przy `next build`.
 */
const API_URL = process.env.API_URL ?? "http://127.0.0.1:3001";

/** Nagłówki bezpieczeństwa dla wszystkich odpowiedzi (CSP z nonce ustawia src/proxy.ts). */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Pełny adres tylko w obrębie aplikacji; na zewnątrz wyłącznie domena.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Starsze przeglądarki bez CSP frame-ancestors – ochrona przed osadzaniem w obcej ramce.
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  rewrites() {
    return Promise.resolve([{ source: "/api/:path*", destination: `${API_URL}/:path*` }]);
  },
  headers() {
    return Promise.resolve([{ source: "/:path*", headers: securityHeaders }]);
  },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
