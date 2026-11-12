"use client";

import pl from "../../messages/pl.json";
import "./globals.css";

/**
 * Ostatnia linia obrony: błąd w głównym układzie aplikacji. Zastępuje cały dokument, więc
 * dostawca tłumaczeń jest niedostępny – teksty wprost z pliku tłumaczeń (na start tylko pl).
 * Własna strona, bo domyślna Next.js używa stylów inline blokowanych przez CSP.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  const t = pl.globalError;
  return (
    <html lang="pl">
      <body className="min-h-dvh font-sans antialiased">
        <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-4 p-6">
          <h1 className="text-2xl font-bold">{t.title}</h1>
          <p className="text-ink-muted">{t.text}</p>
          <button
            type="button"
            onClick={retry}
            className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink"
          >
            {t.retry}
          </button>
        </main>
      </body>
    </html>
  );
}
