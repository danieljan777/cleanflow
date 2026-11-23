/**
 * Parser polskich adresów wpisywanych przez użytkowników (Etap 2, krok 10a) → zapytanie do
 * geokodera w jedynym formacie, który przyjmuje GUGiK UUG: „Miejscowość, Ulica Numer”.
 *
 * Użytkownicy piszą swobodnie („ul. Puławska 88/14, 02-595 Warszawa”, „Warszawa, al. Jerozolimskie
 * 100”), a geokoder na „ul. X 12, 00-916 Warszawa” odpowiada brakiem wyniku. Parser jest celowo
 * KONSERWATYWNY: gdy nie umie ustalić miejscowości, ulicy albo numeru, zwraca błąd zamiast zgadywać –
 * zgadnięty adres dawałby błędną lokalizację zapisaną jako prawdziwa. Brak miejscowości (adres bez
 * przecinka lub tylko „ulica numer”) jest błędem.
 *
 * Reguły ustalone na prawdziwych odpowiedziach UUG: „ul./ulica” usuwamy (oficjalne nazwy jej nie
 * mają: „Floriańska” = 1,0, „ul. Floriańska” = 0,87), a „plac”, „aleja” i „osiedle” zostawiamy w pełnej
 * formie („plac Defilad” = 1,0, „Defilad” = 0,79). Numer lokalu (`/14`, `m. 14`, `lok. 14`) odcinamy –
 * zostawiony przekłada się na numer budynku i zwraca inną ulicę.
 */
export type AddressParseError = "city_missing" | "street_missing" | "number_missing";

export type AddressParseResult =
  | { ok: true; city: string; street: string; number: string; query: string }
  | { ok: false; reason: AddressParseError };

const POSTAL_CODE = /\b\d{2}\s?-\s?\d{3}\b/g;
const COUNTRY = /^(polska|poland|pl)$/i;
/**
 * Ulica (dowolny tekst, także zaczynający się od cyfry: „3 Maja”) + numer budynku + opcjonalny lokal.
 * Grupa ulicy jest LENIWA: numerem budynku ma być pierwszy numer, po którym zostaje już tylko lokal
 * („Marszałkowska 12 m. 5” → 12), a nie ostatni („12 m.” jako ulica i 5 jako budynek).
 */
const STREET_AND_NUMBER =
  /^(.*?\S)\s+(\d+[A-Za-z]?)(?:\s*[/-]\s*\d+[A-Za-z]?)?(?:\s+(?:m|lok|mieszk)\.?\s*\d+[A-Za-z]?)?$/i;

/** Samo słowo typu ulicy bez nazwy („ul. 12”, „plac 5”) – to nie jest ulica. */
const TYPE_WORD_ONLY = /^(?:ul\.?|ulica|pl\.?|plac|al\.?|aleja|aleje|os\.?|osiedle)$/i;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** „ul./ulica” znika; „pl./al./os.” rozwijamy do pełnych słów używanych w nazwach oficjalnych. */
function normalizeStreet(raw: string): string {
  return clean(
    raw
      .replace(/^(?:ul\.?|ulica)\s+/i, "")
      .replace(/^pl\.?\s+/i, "plac ")
      .replace(/^al\.?\s+/i, "aleja ")
      .replace(/^os\.?\s+/i, "osiedle "),
  );
}

export function parsePolishAddress(input: string): AddressParseResult {
  const parts = input
    .replace(POSTAL_CODE, " ")
    .split(/[,;\n]/)
    .map(clean)
    .filter((p) => p.length > 0 && !COUNTRY.test(p));

  const streetIndex = parts.findIndex((p) => STREET_AND_NUMBER.test(p));
  if (streetIndex === -1) return { ok: false, reason: "number_missing" };
  const match = STREET_AND_NUMBER.exec(parts[streetIndex] ?? "");
  const street = normalizeStreet(match?.[1] ?? "");
  const number = match?.[2] ?? "";
  if (street === "" || TYPE_WORD_ONLY.test(street)) {
    return { ok: false, reason: "street_missing" };
  }

  const city = parts.find((p, i) => i !== streetIndex && !/\d/.test(p));
  if (city === undefined) return { ok: false, reason: "city_missing" };

  return { ok: true, city, street, number, query: `${city}, ${street} ${number}` };
}
