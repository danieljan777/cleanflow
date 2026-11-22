# CleanFlow — handoff (stan na 2026-11-22)

Notatka do wznawiania pracy w nowej sesji. Źródła: eksport sesji z 12–19.11.2026
(`/home/dj/AI/ocena-planu-aplikacji-dla-firm-sprz-taj-cych-local-c2.json`, 3080 wiadomości),
plan `/home/dj/Pobrane/Plan_Aplikacji_Firmy_Sprzatajace.pdf` oraz realny stan repo.
**Gdy eksport i repo się różnią, wygrywa repo (`git log`, `git status`).**

## 1. Cel i ustalenia startowe

- Komercyjny SaaS **CleanFlow** dla firm sprzątających w Polsce: CRM, kalendarz, zlecenia,
  faktury z KSeF, płatności, PWA pracownika, strona rezerwacji. Pełny plan, realizowany etapami.
- Budowa lokalnie na tej maszynie, konto demo do testów, UI proponuje asystent.
- Firmy pilotażowe: są. Konta sandbox (Przelewy24, SMSAPI, mapy): użytkownik założy, gdy dojdzie do tych modułów.
  Asystent **nie zakłada kont i nie przyjmuje haseł/kluczy w czacie**.
- Tylko język polski, ale kod przygotowany pod tłumaczenia (wszystkie teksty w `apps/web/messages/pl.json`).
- Repo: `/home/dj/projekty/cleanflow`, GitHub prywatne `danieljan777/cleanflow`, gałąź `main`.

## 2. Stan prac

Repo (zweryfikowane 22.11): gałąź `main`, `git status` czysty, zsynchronizowana z `origin/main`,
38 commitów, ostatni `a441c45` (odświeżona lista zleceń).

| Etap / krok                                                                                 | Status        | Commit                         |
| ------------------------------------------------------------------------------------------- | ------------- | ------------------------------ |
| Etap 1: kroki 0–10 (monorepo, DB + RLS, auth, 2FA, szkielet web, CI, konto demo)            | zamknięty     | `0bdb494`                      |
| Etap 2 / 1: schemat CRM (klienci, obiekty)                                                  | zamknięty     | `41a0c90`                      |
| Etap 2 / 2: UI CRM                                                                          | zamknięty     | `1b84714`                      |
| Etap 2 / 3: katalog usług                                                                   | zamknięty     | `b480a84`                      |
| Etap 2 / 4: kartoteki pracowników                                                           | zamknięty     | `a1e1447`                      |
| Etap 2 / 5: zlecenia ze statusami i checklistą                                              | zamknięty     | `bac26b3`                      |
| Design A–D (tokeny, landing `/`, pulpit `/pulpit`, font display) — poza planem, na życzenie | zamknięty     | `3e70118`…`1cb2a88`            |
| Etap 2 / 6: kalendarz (tydzień → dzień/tydzień/miesiąc, walidacja `?od/?do`)                | zacommitowany | `0c49570`, `3792939`…`65bf903` |
| Etap 2 / 7: pulpit z KPI, alertami, kalendarzem tygodniowym                                 | zacommitowany | `b9d22f8`, `ad9fd58`           |
| Seed demo (klienci, pracownicy, usługi, zlecenia) + odświeżona lista zleceń                 | zacommitowany | `5af263f`, `a441c45`           |

**Do zweryfikowania na starcie (nie sprawdzałem tego przy pisaniu notatki):**

- Czy `pnpm check` jest zielony na `a441c45` (eksport kończy się w trakcie uruchamiania e2e kalendarza;
  `apps/web/e2e/calendar.spec.ts` istnieje w repo).
- Czy kalendarz ma **wykrywanie kolizji** ekip (plan, rozdz. 5.2, wymienia je wprost) — w historii commitów nie ma go jawnie.
- GUS i geokodowanie adresów (Faza 1 wg planu) — brak śladu w commitach, najpewniej niezrobione.

## 3. Roadmapa z planu (co zostało)

- **Faza 1 (rdzeń)** — domknąć: kolizje w kalendarzu, GUS, mapy/geokodowanie (patrz wyżej).
- **Faza 2 — Finanse:** faktury, **KSeF** (najpierw środowisko testowe MF), biała lista VAT, Przelewy24/PayU, wyceny.
  Pozycja menu „Faktury” jest na razie zablokowana (`href: null` w `apps/web/src/components/nav-items.ts`).
  Przed KSeF: sprawdzić aktualną dokumentację API KSeF i schemat FA(3) — nie pisać z pamięci.
- **Faza 3:** PWA pracownika (offline, zdjęcia, podpis), SMS/e-mail, strona rezerwacji i panel klienta.
- **Faza 4:** magazyn, raporty, integracje, publiczne API. **Faza 5:** testy wydajnościowe/penetracyjne, RODO, start 1.0.

## 4. Zasady pracy (obowiązują)

- **Jedna zmiana naraz:** opis kroku (zakres, cel/skutki, komenda testowa z oczekiwanym wynikiem, rollback)
  → akceptacja użytkownika → wykonanie → raport. Jeden krok = jeden commit z testem; rollback przez `git revert`.
  Większe kroki dzielone na podkroki z osobną akceptacją. Zmiany systemowe (sudo, demony, PATH) to osobne kroki.
- Przed krokiem `git status` (po kompresji kontekstu może leżeć niezacommitowany szkic — przejrzeć, nie nadpisywać).
- Po każdym teście, który przeszedł od razu: **test negatywny / mutacja** (celowo zepsuć warunek, sprawdzić, że test pada,
  uruchamiając testy WSZYSTKICH warstw pilnujących danej rzeczy).
- Lint poprawiany w kodzie, bez `eslint-disable`. Komunikacja po polsku.
- Sekrety tylko w `.env` (chmod 600, poza gitem), nie wypisywać. Nie czytać prywatnych kluczy.
- Operacje niszczące wobec bazy (DROP, `docker compose down -v`) tylko po jawnej zgodzie w czacie;
  preferować wąskie `DROP TABLE x, y CASCADE` zamiast kasowania wolumenu.
- `rm -rf`, force-push i `git reset --hard` bywają zablokowane regułami użytkownika — nie szukać obejść, zgłosić.
- Design: po każdym kroku zrzut na desktopie i telefonie, kontrast WCAG AA liczyć przed wpisaniem koloru.
  Użytkownik ocenił wcześniejszy landing jako „toporny” — jakość wizualna ma znaczenie.
- Konto demo (`demo@cleanflow.local`) jest celowo publiczne; hasło jest w seedzie, nie powielam go tutaj.
  API blokuje na nim zmianę hasła, 2FA i wylogowanie ze wszystkich urządzeń (403 `auth.demo_locked`).

## 5. Środowisko i pułapki (najważniejsze)

- Każda komenda: `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null; nvm use >/dev/null`
  (Node 24 z `.nvmrc`; domyślny nvm to 22, systemowy 20 — nie zmieniać). pnpm 12.18 przez corepack. TypeScript zostaje na `~6.0.x`.
- Infrastruktura: `docker compose` (Postgres 18, Valkey, Mailpit, RustFS jako S3), porty tylko na 127.0.0.1.
  Są też cudze kontenery użytkownika — nie ruszać; `portal_apartamenty_db` może kolidować z portem 5432.
- Role DB: `cleanflow` (superuser — tylko role i bazy testowe), `cleanflow_owner` (migracje), `cleanflow_app` (API, bez BYPASSRLS).
  Nowa baza: `pnpm db:setup-roles && pnpm db:migrate`.
- **RLS:** dane firmy tylko przez `withTenant(db, tenantId, tx => …)`. Każda nowa tabela z `tenant_id` = ENABLE + FORCE RLS + polityki
  (test-strażnik to wymusza). Tabela potomna z dwiema kolumnami firmowymi → złożony FK `(dziecko_id, tenant_id)` na `rodzic(id, tenant_id)`
  i `UNIQUE(tenant_id, id)` na rodzicu od razu przy tworzeniu. Wyjątek: relacje opcjonalne (np. `jobs` → obiekt/pracownik/usługa)
  sprawdzane ręcznie w serwisie. Drizzle-kit potrafi wygenerować `UNIQUE INDEX` po FK, który go wymaga — poprawić kolejność ręcznie.
- **Web (Next.js 16)** ma zmienione konwencje — czytać `node_modules/next/dist/docs/` (np. `proxy.ts` zamiast middleware).
  CSP z nonce: żadnych `style=""` w JSX, tylko klasy Tailwind. Ochrona stron ma dwie warstwy (`src/proxy.ts` + `requireSession()`).
- Kwoty: w bazie i API zawsze grosze, w formularzu złote (konwersja tylko na granicy formularza).
- `FormData.get()` dla niewyrenderowanego pola zwraca `null`, nie `undefined` → używać `?? ""`, inaczej formularz po cichu nic nie wyśle.
- Podgląd: **`http://localhost:3000`, nie `127.0.0.1`** (guard CSRF po `Origin`). `pnpm test:e2e`/`pnpm check --force` przebudowuje `.next`
  pod port testowy 3101 — przed pokazem live: `unset API_URL API_PORT WEB_PORT`, `pnpm -s build`, restart `pnpm -s start`.
- Serwery podglądu to gołe procesy w tle — przed pokazem sprawdzić `ss -ltnp | grep -E ':3000|:3001'`.
- Publiczny podgląd: tunel `cloudflared` (quick, bez konta, adres losowy i tymczasowy) + dopisanie adresu do `WEB_ORIGINS` w `.env`
  i restart API. **W `.env` może zostać nieaktualny adres tunelu z 19.11** — zbędny, bez wpływu na kod. Trwały staging = osobny krok (VPS + Docker + HTTPS).
- `git commit -m` z backtickami w treści wycina fragment — długie opisy przez `git commit -F plik`.

## 6. Gdzie szukać szczegółów

- Pełne notatki robocze z poprzedniej sesji (Hermes Agent, ~45 KB pułapek, czytelne jako zwykły Markdown):
  `/home/dj/.hermes/skills/software-development/cleanflow-dev/SKILL.md`
  oraz `/home/dj/.hermes/skills/devops/jedna-zmiana/SKILL.md`. Claude Code **nie ładuje ich automatycznie** —
  przy pracy nad konkretnym obszarem (RLS, auth, CI, formularze) warto przeczytać właściwą sekcję.
- Szczegóły CI: `references/ci.md` obok skilla `cleanflow-dev`.
- Repo: `README.md` (zasady: grosze, UTC → `Europe/Warsaw`, brak tekstów na sztywno, RLS), `docs/prototyp/` (klikalny prototyp UI).
- Plan produktu: `/home/dj/Pobrane/Plan_Aplikacji_Firmy_Sprzatajace.pdf` (rozdz. 3 — moduły, 5 — fazy).

## 7. Sugerowany pierwszy ruch w nowej sesji

1. `cd /home/dj/projekty/cleanflow && git status -sb && git log --oneline | head`
2. `pnpm check` (potwierdzić zielony stan; to nadpisze `.next`, patrz pułapka wyżej).
3. Zaproponować użytkownikowi następny krok wg sekcji 3 (kolizje w kalendarzu → GUS/geokodowanie → Faza 2) i czekać na akceptację.
