# CleanFlow

Platforma SaaS all-in-one dla firm sprzątających w Polsce: CRM, grafik ekip, zlecenia,
faktury z KSeF, płatności online, aplikacja pracownika (PWA) i strona rezerwacji.

> Status: wczesny etap budowy (fundamenty). Kod nie jest jeszcze gotowy do produkcji.

## Wymagania

- Node.js 24 LTS (wersja w `.nvmrc`) – `nvm use`
- pnpm przez corepack – `corepack pnpm …`
- Docker + Docker Compose (od kroku 3)

## Struktura (docelowo)

```
apps/
  api/        NestJS – backend, moduły domenowe
  web/        Next.js – panel firmy, strona rezerwacji, PWA pracownika
packages/
  shared/     typy i walidacja wspólne dla frontendu i backendu
  ui/         system projektowy
docs/
  prototyp/   klikalny prototyp interfejsu (HTML)
```

## Zasady

- Kwoty przechowywane jako liczby całkowite w groszach; czas w UTC, wyświetlanie w `Europe/Warsaw`.
- Żadnych tekstów na sztywno w interfejsie – wyłącznie klucze tłumaczeń (start: `pl`).
- Izolacja danych firm przez PostgreSQL Row-Level Security.
- Jeden krok = jeden commit z testem; wycofanie przez `git revert`.
