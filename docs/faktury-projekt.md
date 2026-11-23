# Faktury i KSeF: research i projekt (krok 11a)

> Stan na **2026-11-23**. Notatka z researchu, **bez kodu**. Każdy fakt ma źródło i status:
> **[P]** potwierdzone w źródle pierwotnym (czytane bezpośrednio), **[Ś]** potwierdzone tylko w streszczeniu
> narzędzia (nie czytane dosłownie), **[N]** niepotwierdzone / do sprawdzenia, **[W]** wniosek lub hipoteza autora.
> To nie jest porada prawna ani podatkowa. Decyzje księgowe (zaokrąglenia, stawki, zwolnienia) powinien
> potwierdzić księgowy.

## 1. Co jest obowiązkowe i od kiedy

Źródła: [Co warto wiedzieć przed startem II etapu](https://ksef.podatki.gov.pl/wyjasnienia/co-warto-wiedziec-przed-startem-ii-etapu-wdrozenia-krajowego-systemu-e-faktur/)
(zmodyfikowano 31.03.2026), [Etapy wdrożenia](https://ksef.podatki.gov.pl/etapy-wdrozenia-ksef) (zmodyfikowano 29.05.2026),
[Poniżej 10 000 zł](https://ksef.podatki.gov.pl/ponizej-10-000-zl/) (zmodyfikowano 20.11.2025),
[Pytania i odpowiedzi](https://ksef.podatki.gov.pl/pytania-i-odpowiedzi-ksef-20/) (czytane w ok. 27%, reszta [Ś]).

| Fakt                                                                                                                                                                                                                                         | Status                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Duzi (sprzedaż 2024 > 200 mln zł z VAT): KSeF obowiązkowy od **1.02.2026**                                                                                                                                                                   | [P]                      |
| Pozostali przedsiębiorcy: od **1.04.2026**                                                                                                                                                                                                   | [P]                      |
| Najmniejsi: do końca 2026 brak obowiązku, dopóki sprzedaż udokumentowana fakturami w danym miesiącu (brutto) nie przekracza **10 000 zł**; po przekroczeniu obowiązek od tej faktury i **bez powrotu**. Od **1.01.2027** KSeF dla wszystkich | [P]                      |
| Do progu nie wlicza się m.in. sprzedaży dla osób fizycznych nieprowadzących działalności (B2C), z kasy rejestrującej, faktur wyłączonych przepisami                                                                                          | [P]                      |
| Podatnik zwolniony z VAT: co do zasady ma te same terminy (osobnej daty brak)                                                                                                                                                                | [P]/[Ś]                  |
| B2C: faktura **nie musi** być w KSeF, można poza nim; w KSeF dobrowolnie                                                                                                                                                                     | [P]                      |
| Kary: w 2026 „nie są nakładane kary za błędy”; odroczone do **1.01.2027**. Wysokości i podstawy **nie znaleziono**                                                                                                                           | [P] (okres), [N] (kwoty) |
| Obowiązek **odbierania** faktur w KSeF od 1.02.2026                                                                                                                                                                                          | [P]                      |
| Od 1.01.2027 numer KSeF w tytule przelewu (nowy art. 108g ustawy o VAT)                                                                                                                                                                      | [Ś]                      |

**Wniosek [W]:** dziś (23.11.2026) klienci CleanFlow, czyli małe firmy sprzątające, są już prawie na pewno
objęci obowiązkiem (chyba że nie przekraczają 10 tys. zł brutto/mies. faktur B2B). Od 1.01.2027 obejmie
to wszystkich. KSeF jest więc **wymogiem produktu fakturującego**, a nie dodatkiem. Jest to też największe
ryzyko harmonogramu Fazy 2.

### Tryby wystawiania (strony MF)

- **online**: wysyłka do KSeF w czasie rzeczywistym; faktura uznana za wystawioną w dniu przesłania, o ile zgadza się z P_1 [P].
- **offline24**: wystawienie bez połączenia, wysyłka najpóźniej następnego dnia roboczego; wymaga certyfikatu KSeF typu 2 i kodów QR [P]/[Ś].
- **offline** (niedostępność KSeF): wysyłka następnego dnia roboczego po zakończeniu niedostępności; w treści stron różne sformułowania [P], dokładny termin do potwierdzenia w ustawie [N].
- **awaryjny**: wysyłka do 7 dni roboczych od końca awarii; tylko tu wolno wydać fakturę nabywcy przed wysyłką [P]/[Ś].
- **awaria całkowita**: terminów i definicji prawnych strony nie podają [N].

## 2. API KSeF 2.0

Źródła: repozytorium [CIRFMF/ksef-api](https://github.com/CIRFMF/ksef-api) (dawniej `ksef-docs`; pliki
`srodowiska.md`, `uwierzytelnianie.md`, `sesja-interaktywna.md`, `limity/limity.md`, `api-changelog.md`) oraz
[Wsparcie dla integratorów](https://ksef.podatki.gov.pl/ksef-na-okres-obligatoryjny/wsparcie-dla-integratorow/) (zmodyfikowano 19.11.2026).
Najnowszy numerowany wpis changelogu: **2.10.0** (TEST 16.11.2026; PROD jeszcze „-”) [P]. Zawartość może się zmienić: przed pisaniem kodu sprawdź changelog.

**Środowiska [P]:**

| Środowisko              | API                                       | Skutek prawny                                                   |
| ----------------------- | ----------------------------------------- | --------------------------------------------------------------- |
| TEST                    | `https://api-test.ksef.mf.gov.pl/docs/v2` | brak; dane „zanonimizowane”, współdzielone między integratorami |
| DEMO (przedprodukcyjne) | `https://api-demo.ksef.mf.gov.pl/docs/v2` | brak; **faktyczne** dane uwierzytelniające                      |
| PROD                    | `https://api.ksef.mf.gov.pl/docs/v2`      | **tak**                                                         |

`ksef-test.mf.gov.pl` **nie** jest hostem API (występuje tylko jako lokalizacja pliku `UPO-v4_3.xsd`). Wcześniejsze wyniki wyszukiwania
tak sugerowały, co się nie potwierdziło. OpenAPI 3.0.4: `…/docs/v2/openapi.json` (osobno dla każdego środowiska).

**Uwierzytelnianie [P]:** dwie metody: podpis XAdES albo token KSeF. Kontekst logowania to np. NIP firmy; podmiot musi mieć co najmniej jedno
aktywne uprawnienie w tym kontekście. Przepływ: `POST /auth/challenge` (10 min) → `/auth/xades-signature` lub `/auth/ksef-token` →
`GET /auth/{ref}` → `POST /auth/token/redeem` (jednorazowo: accessToken JWT + refreshToken do 7 dni) → `/auth/token/refresh`.
Na **TEST dopuszczalny jest samodzielnie wygenerowany certyfikat** (self-signed) i losowy NIP. Kod przykładowy generujący takie certyfikaty jest w dokumentacji (C#, Java).
Na PROD zalecany certyfikat KSeF.

**Wysyłka (sesja interaktywna) [P]:** klucz AES-256 + IV; XML szyfrowany AES-256-CBC (PKCS#7); klucz AES szyfrowany RSA-OAEP (SHA-256) kluczem publicznym MF →
`POST /sessions/online` (sesja 12 h) → `POST …/invoices` (skróty SHA-256, rozmiary, treść Base64; weryfikacja asynchroniczna) → `…/close` (zbiorcze UPO).
Status, UPO i numer KSeF: dokumenty **nie czytane** [N].

**Limity [P]:** faktura 1 MB (z załącznikiem 3 MB); 10 000 faktur w sesji; limity TEST = PROD; 429 z `Retry-After`. Wartości req/s i req/min: **nie** potwierdzono w czytanych plikach [N].

**Integrator wielu podatników [N]:** w kontekście każdego NIP-u potrzebne jest uprawnienie (wzmianka o ZAW-FA). Pliki `uprawnienia.md`, `tokeny-ksef.md`,
`certyfikaty-KSeF.md` **nie zostały przeczytane**. To **kluczowa luka** dla SaaS: musimy ustalić, jak firma sprzątająca nadaje CleanFlow uprawnienie
i jak przechowujemy jej token lub certyfikat.

**Biblioteki [P]:** oficjalne klienty C# i Java (`ksef-client-csharp`, `ksef-client-java`). **Klienta TypeScript nie znaleziono** [P]; mamy OpenAPI, ale generacja klienta nie została sprawdzona [N].
Szyfrowanie (AES/RSA) i podpis XAdES trzeba więc będzie zrealizować w Node (moduł `crypto`) albo biblioteką; do oceny w 11e.

## 3. Schemat FA(3)

Źródła: [Broszura informacyjna FA(3), sierpień 2026](https://ksef.podatki.gov.pl/media/nuclnu0w/broszura-informacyjna-dotyczaca-struktury-logicznej-fa-3.pdf)
(przeczytana lokalnie jako tekst, wszystkie cytowane niżej pola [P]), schemat XSD: <https://crd.gov.pl/wzor/2025/06/25/13775/> (część czytana przez narzędzie [Ś]).
FA(3) obowiązuje dla **wszystkich** faktur ustrukturyzowanych od 1.02.2026, także dla korekt faktur z FA(2)/FA(1) [P].

**Struktura [P]:** `Naglowek`, `Podmiot1` (sprzedawca), `Podmiot2` (nabywca), `Podmiot3` (0..100, opcjonalny), `PodmiotUpowazniony`,
`Fa` (obowiązkowy), `Stopka`, `Zalacznik` (wymaga zgłoszenia w e-US). Obowiązkowe: Naglowek, Podmiot1, Podmiot2, Fa.

**Formaty [P]:** XML UTF-8; kwoty z kropką, bez separatora tysięcy, **do 2 miejsc**; ceny jednostkowe (P_9A, P_9B) i opusty (P_10) do **8 miejsc**;
ilość (P_8B) do **6 miejsc**; ujemne z minusem; daty `RRRR-MM-DD`; `DataWytworzeniaFa` w UTC (`…Z`); teksty zwykle do 256 znaków (nazwy, adresy, P_7 do 512).
NIP nabywcy **musi** być w polu `NIP`, nie w `NrVatUE`/`NrID` (inaczej faktura nie zostanie mu udostępniona w KSeF).

**Pola główne [P]:**

- `KodWaluty` (PLN), `P_1` data wystawienia, `P_2` **kolejny numer faktury w ramach jednej lub więcej serii, jednoznacznie identyfikujący fakturę**. **To nie jest numer KSeF.** XSD nie narzuca formatu (1–256 znaków).
- `P_6` data dostawy/wykonania usługi (gdy różna od P_1 i wspólna dla pozycji), `OkresFa` (`P_6_Od`/`P_6_Do`) dla usług rozliczanych okresowo (art. 19a ust. 3 i 4 ustawy). **Istotne dla firm sprzątających z umowami miesięcznymi.**
- Sumy per stawka: `P_13_1`/`P_14_1` (23% lub 22%), `P_13_2`/`P_14_2` (8%/7%), `P_13_3`/`P_14_3` (5%), `P_13_6_1` (0%), `P_13_7` (zwolnione), `P_13_8`–`P_13_11` (poza terytorium, odwrotne obciążenie, marża). `P_15` = należność ogółem.
- Wiersze `FaWiersz` (do 10 000): `NrWierszaFa`, `P_7` nazwa, `P_8A` miara, `P_8B` ilość, `P_9A` cena netto (lub `P_9B` brutto), `P_10` opust, `P_11` wartość netto (lub `P_11A` brutto), `P_12` stawka. Dopuszczalne `P_12`: `23, 22, 8, 7, 5, 4, 3, 0 KR, 0 WDT, 0 EX, zw, oo, np I, np II`.
- `RodzajFaktury`: `VAT`, `KOR`, `ZAL`, `ROZ`, `UPR`, `KOR_ZAL`, `KOR_ROZ`.

**Adnotacje (obowiązkowy element `Fa/Adnotacje`) [P]:** `P_16` metoda kasowa, `P_17` samofakturowanie, `P_18` odwrotne obciążenie, `P_18A` podzielona płatność: wartość **1 = tak, 2 = nie** (dla P_18A „tak” tylko gdy należność > 15 000 zł i towar/usługa z załącznika 15).
`Zwolnienie`: `P_19=1` + jedno z `P_19A` (przepis ustawy, np. art. 43 ust. 1 pkt 37, **art. 113 ust. 1 i 9**), `P_19B`, `P_19C`, albo `P_19N=1` gdy brak zwolnienia.
W przykładach broszury (przyp. 12 i 13) dla zwykłej sprzedaży pojawiają się też `NoweSrodkiTransportu/P_22N=1`, `P_23=2`, `PMarzy/P_PMarzyN=1` [W: wzorzec z przykładów, nie z opisu obligatoryjności].

**Zwolnienie podmiotowe [W]:** wielu drobnych przedsiębiorców jest zwolnionych z VAT (art. 113). Wtedy faktura ma stawkę `zw`, kwotę w `P_13_7` i `P_19=1` z podstawą prawną. Model musi więc obsługiwać **status VAT firmy (czynny / zwolniony)**.
Nie znaleziono w źródłach, czy sprzątanie ma jakąś preferencyjną stawkę. Nie zakładamy tego bez księgowego.

**Korekty [P]:** `RodzajFaktury=KOR`, `DaneFaKorygowanej` (data, numer, numer KSeF faktury korygowanej; do 50 000), `PrzyczynaKorekty` (fakultatywna), `TypKorekty` 1/2/3 (data ujęcia),
wiersze „przed”/„po” (`StanPrzed=1`) albo różnice. Błędny NIP nie podlega korekcie, wymagana jest korekta do wartości zerowych.

**Płatność [P]:** `FormaPlatnosci` 1 gotówka, 2 karta, 3 bon, 4 czek, 5 kredyt, 6 przelew, 7 mobilna; `Zaplacono`/`DataZaplaty`; `TerminPlatnosci/Termin`; `RachunekBankowy/NrRB`.

**Rozliczenie kwot, zaokrąglenia [N]:** broszura **nie zawiera** reguł zaokrąglania (wyszukiwanie „zaokr” bez wyników). Opisuje tylko dwie metody wykazywania:
od ceny netto (suma netto per stawka + VAT) albo od brutto (`KP = WB × SP/(100+SP)`, art. 106e ust. 7 i 8; `P_9B`/`P_11A`). **Wybór metody i zaokrąglenia musi zatwierdzić księgowy.** To najważniejsza otwarta decyzja modelu.

**FA(2) vs FA(3) [N]:** nie porównywano. Z XSD [Ś]: nowe m.in. `Zalacznik`, `TypKorekty`, `KOR_ZAL`/`KOR_ROZ`, rozszerzony `Podmiot3`.

## 4. Wnioski dla modelu danych (propozycja do 11b)

1. **Faktura niezmienna po wystawieniu** [W]. Zmiana = faktura korygująca. Stany: `szkic` → `wystawiona`; KSeF to osobny, równoległy stan wysyłki.
2. **Numeracja:** tabela serii per tenant (prefiks, rok/miesiąc), numer nadawany **w transakcji z blokadą wiersza** w momencie wystawienia (bez dziur i duplikatów, unikalność `(tenant, seria, numer)`). Format zostawiamy konfigurowalny, bo XSD go nie narzuca.
3. **Kwoty w groszach** (spójnie z resztą systemu); sumy per stawka zgodne z `P_13_x`/`P_14_x`; `P_15` jako suma. **Cena jednostkowa**: schemat dopuszcza 8 miejsc po przecinku, a my mamy grosze. W MVP ograniczamy do pełnych groszy lub dodajemy kolumnę z wyższą precyzją. Do decyzji w 11b.
4. **Stawki** jako enum zgodny z `P_12` (MVP: `23`, `8`, `5`, `0 KR`, `zw`); status VAT tenanta (czynny/zwolniony) + podstawa zwolnienia (`P_19A`).
5. **Daty:** `data_wystawienia` (P_1), `data_sprzedazy` (P_6), opcjonalnie okres (`P_6_Od`/`P_6_Do`) dla usług cyklicznych; czas techniczny w UTC.
6. **Powiązania:** faktura ↔ klient (snapshot danych nabywcy w chwili wystawienia, bo dane klienta się zmieniają), pozycje ↔ usługi z katalogu i zlecenia (`jobs`) jako źródło pozycji.
7. **Pola KSeF (puste na początku):** `ksef_status`, `ksef_numer`, `ksef_wyslano_at`, `upo` (referencja), tryb (`online/offline24/…`), odpowiedź błędu. Bez wysyłki w 11b.
8. **Dane wrażliwe:** token/certyfikat KSeF per tenant przechowujemy **zaszyfrowane** (można oprzeć się na wzorcu z `apps/api/src/auth/mfa.crypto.ts`, użytym przy sekretach 2FA), nigdy w logach.
9. **RLS** na każdej nowej tabeli (jak dotychczas); dane faktur objęte retencją (ustawowy okres przechowywania do ustalenia z księgowym [N]).

## 5. Proponowany podział dalszych kroków

| Krok      | Zakres                                                                                                                                                                                | Ryzyko                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **11b**   | Schemat DB: serie, faktury, pozycje, stawki, status VAT tenanta; migracja, RLS, testy bazy                                                                                            | niskie (poza decyzją o zaokrągleniach)      |
| **11c**   | API: szkic → wystawienie (numeracja), korekta, lista, PDF/podgląd; walidacje kwot                                                                                                     | średnie                                     |
| **11d**   | UI: lista faktur, formularz z klienta/zlecenia, odblokowanie menu „Faktury”                                                                                                           | średnie                                     |
| **11e-0** | **Spike** KSeF na TEST: przeczytać nieprzeczytane pliki (uprawnienia, tokeny, certyfikaty, UPO, offline), wygenerować FA(3) XML, zwalidować z XSD, wysłać na `api-test` z self-signed | **wysokie** (kryptografia, brak klienta TS) |
| **11e**   | Integracja KSeF: wysyłka, status, UPO, kolejka i ponowienia, tryby offline                                                                                                            | wysokie                                     |

**Decyzje, które muszą zapaść przed 11b:** (a) metoda liczenia VAT i zaokrąglenia (netto vs brutto), (b) obsługa firm zwolnionych z VAT od startu, (c) precyzja ceny jednostkowej, (d) czy 11e-0 (spike) idzie przed 11c, bo wynik może zmienić model.

## 6. Czego NIE potwierdzono (lista otwartych pytań)

- Wysokość i podstawa kar KSeF od 2027 r.
- Reguły zaokrągleń VAT na fakturze (broszura milczy).
- Sposób nadawania uprawnień integratorowi / przechowywania tokenów (pliki `uprawnienia.md`, `tokeny-ksef.md`, `certyfikaty-KSeF.md`, `sesja-sprawdzenie-stanu-i-pobranie-upo.md`, `tryby-offline.md` nieprzeczytane).
- Format numeru KSeF i endpointy statusu/UPO (nieprzeczytane).
- Metoda generowania testowego NIP; limity req/s dla poszczególnych operacji.
- Różnice FA(2) → FA(3), pełne wymagania dla `ZAL`/`ROZ`, `StanPrzed` w praktyce.
- Okres przechowywania faktur i wymogi archiwizacji (poza zakresem researchu).
- Strony MF po datach ostatniej modyfikacji mogły się zmienić.
