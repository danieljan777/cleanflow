# Spike KSeF (krok 11e-0)

Eksperyment sprawdzający na **środowisku TEST** KSeF 2.0 (`https://api-test.ksef.mf.gov.pl/v2`), czy CleanFlow
może wystawiać faktury FA(3) w imieniu firm. **To nie jest kod produkcyjny**: skrypty są jednorazowe, bez
testów jednostkowych i bez obsługi wszystkich błędów. Wnioski są w [docs/faktury-projekt.md](../../docs/faktury-projekt.md)
(sekcja 7). Skrypty działają **wyłącznie** na adresie `api-test.ksef.mf.gov.pl` (`lib.mjs` przerywa pracę dla innego adresu).

## Wymagania

Node 24 oraz `openssl` i `xmllint` (pakiet `libxml2-utils`) w systemie. **Bez zależności npm**: podpis XAdES
składamy ręcznie z `node:crypto`, a kanonikalizację (Exclusive C14N) robi `xmllint --exc-c14n`.

## Uruchomienie (w tej kolejności, z katalogu `spikes/ksef`)

```bash
node 00-fetch.mjs        # schematy XSD z oficjalnego repozytorium MF → .cache/
node 01-fa3.mjs          # losuje NIP-y testowe, generuje fakturę FA(3) i waliduje ją z XSD
node 02-auth.mjs         # certyfikat self-signed, podpis XAdES, tokeny dostępowe → .out/
node 03-send.mjs         # szyfrowanie, sesja interaktywna, wysyłka, numer KSeF, UPO
node 04-integrator.mjs   # model SaaS: nadanie uprawnienia podmiotowi i wystawianie w imieniu klienta
node 05-probes.mjs       # sondy: duplikat, niespójne sumy, VAT o 1 grosz
node 06-tamper.mjs       # kontrola negatywna: zmodyfikowany podpis jest odrzucany
```

Pliki wynikowe (`.cache/`, `.out/`: klucze testowe, tokeny, XML-e, UPO) są ignorowane przez git. Tokeny i klucze
dotyczą wyłącznie środowiska TEST i wygasają po minutach lub dniach, ale nie wolno ich commitować.

## Uwagi

- `api()` w `lib.mjs` ponawia żądanie po błędzie sieci (przejściowy timeout zdarzył się raz). W kodzie produkcyjnym
  ponawianie wysyłki faktury musi być idempotentne (KSeF odrzuca duplikat kodem 440), bo po błędzie po wysłaniu
  nie wiadomo, czy żądanie dotarło.
- Certyfikat z `serialNumber=TINPL-<NIP>` i dowolny losowy NIP wystarczają **tylko na TEST**. Na produkcji
  potrzebny jest certyfikat kwalifikowany, pieczęć, Profil Zaufany albo certyfikat KSeF.
