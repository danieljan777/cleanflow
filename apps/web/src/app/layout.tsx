import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible, IBM_Plex_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import "./globals.css";

// next/font pobiera fonty przy BUDOWANIU i serwuje je z naszego serwera – przeglądarka
// klienta nie łączy się z Google (adres IP nie wycieka do zewnętrznej firmy – RODO).
const atkinson = Atkinson_Hyperlegible({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "700"],
  variable: "--font-atkinson",
  display: "swap",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});
/**
 * TYLKO do wielkich nagłówków landingu (klasa `font-display`, patrz globals.css) – Atkinson
 * Hyperlegible jest celowo zoptymalizowany pod czytelność DROBNEGO tekstu (formularze, tabele)
 * i przy rozmiarach 40px+ wygląda ciężko/blokowo. Reszta aplikacji zostaje na Atkinsonie.
 */
const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["700", "800"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return {
    title: { default: t("name"), template: `%s · ${t("name")}` },
    description: t("description"),
  };
}

export const viewport: Viewport = { themeColor: "#0b6b5f", width: "device-width", initialScale: 1 };

/**
 * Każda strona renderowana przy żądaniu: CSP wymaga nowego nonce w KAŻDEJ odpowiedzi,
 * a strona wygenerowana przy budowaniu (np. 404) miałaby skrypty bez nonce – zablokowane.
 */
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html
      lang={locale}
      className={`${atkinson.variable} ${plexMono.variable} ${plusJakarta.variable}`}
    >
      <body className="min-h-dvh font-sans antialiased">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
