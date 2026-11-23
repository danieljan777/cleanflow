import { describe, expect, it } from "vitest";
import { parsePolishAddress } from "./address.js";

/** Zapytanie w formacie UUG: „Miejscowość, Ulica Numer”. */
const query = (input: string) => {
  const r = parsePolishAddress(input);
  return r.ok ? r.query : `BŁĄD:${r.reason}`;
};

describe("parsePolishAddress – poprawne adresy", () => {
  it.each([
    // typowe formy z interfejsu i seeda
    ["ul. Puławska 88/14, Warszawa", "Warszawa, Puławska 88"],
    ["Warszawa, ul. Puławska 88/14", "Warszawa, Puławska 88"],
    ["ul. Puławska 88/14, 02-595 Warszawa", "Warszawa, Puławska 88"],
    ["ul. Puławska 88/14, Warszawa 02-595", "Warszawa, Puławska 88"],
    ["Puławska 88, Warszawa", "Warszawa, Puławska 88"],
    ["ulica Floriańska 3, Kraków", "Kraków, Floriańska 3"],
    ["ul Floriańska 3, Kraków", "Kraków, Floriańska 3"],
    ["UL. FLORIAŃSKA 3, KRAKÓW", "KRAKÓW, FLORIAŃSKA 3"],
    // przedrostki: „ul.” znika, „pl./al./os.” rozwijane
    ["pl. Defilad 1, Warszawa", "Warszawa, plac Defilad 1"],
    ["plac Defilad 1, Warszawa", "Warszawa, plac Defilad 1"],
    ["al. Jerozolimskie 100, Warszawa", "Warszawa, aleja Jerozolimskie 100"],
    ["aleja Jerozolimskie 100, Warszawa", "Warszawa, aleja Jerozolimskie 100"],
    ["os. Słoneczne 4, Poznań", "Poznań, osiedle Słoneczne 4"],
    // numery: litera, lokal na kilka sposobów, zakres
    ["ul. Złota 12A, Warszawa", "Warszawa, Złota 12A"],
    ["ul. Złota 59 m. 7, Warszawa", "Warszawa, Złota 59"],
    ["ul. Złota 59 lok. 7, Warszawa", "Warszawa, Złota 59"],
    ["ul. Złota 59 m 7, Warszawa", "Warszawa, Złota 59"],
    ["ul. Złota 59/7 m. 3, Warszawa", "Warszawa, Złota 59"],
    ["ul. Złota 59-61, Warszawa", "Warszawa, Złota 59"],
    // ulica zaczynająca się od cyfry i z liczbami w nazwie
    ["ul. 3 Maja 5, Gdańsk", "Gdańsk, 3 Maja 5"],
    ["ul. 3 Maja 5/7, Gdańsk", "Gdańsk, 3 Maja 5"],
    ["ul. 3 Maja 12 m. 5, Gdańsk", "Gdańsk, 3 Maja 12"],
    ["al. 1000-lecia 5, Kielce", "Kielce, aleja 1000-lecia 5"],
    // nadmiarowe fragmenty: kraj, dodatkowe części, białe znaki
    ["ul. Złota 59, 00-120 Warszawa, Polska", "Warszawa, Złota 59"],
    ["  ul.   Złota   59 ,   Warszawa  ", "Warszawa, Złota 59"],
    ["ul. Złota 59, pok. 5, Warszawa", "Warszawa, Złota 59"],
    // spacje niełamliwe (częste w tekście wklejonym ze stron www)
    ["ul.\u00a0Złota\u00a059,\u00a0Warszawa", "Warszawa, Złota 59"],
  ])("%s → %s", (input, expected) => {
    expect(query(input)).toBe(expected);
  });
});

describe("parsePolishAddress – brak danych (nigdy nie zgadujemy)", () => {
  it.each([
    ["ul. Złota 59", "city_missing"], // brak miejscowości
    ["Warszawa Złota 59", "city_missing"], // bez przecinka nie rozdzielimy miejscowości od ulicy
    ["02-595 Warszawa", "number_missing"], // sam kod i miejscowość
    ["Warszawa", "number_missing"],
    ["ul. Złota, Warszawa", "number_missing"], // brak numeru
    ["ul. 12, Warszawa", "street_missing"], // sam typ ulicy
    ["plac 5, Warszawa", "street_missing"],
    ["12, Warszawa", "number_missing"], // sam numer
    ["", "number_missing"],
    ["   ", "number_missing"],
  ])("%j → %s", (input, reason) => {
    expect(query(input)).toBe(`BŁĄD:${reason}`);
  });

  it("zwraca składowe: miejscowość, ulicę i numer", () => {
    const r = parsePolishAddress("ul. Puławska 88/14, 02-595 Warszawa");
    expect(r).toEqual({
      ok: true,
      city: "Warszawa",
      street: "Puławska",
      number: "88",
      query: "Warszawa, Puławska 88",
    });
  });
});
