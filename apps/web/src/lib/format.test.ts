import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateInSentence,
  formatDateTime,
  formatMoney,
  formatTimeRange,
} from "./format";

/** Intl używa twardych spacji (U+00A0, U+202F) – w testach zamieniamy je na zwykłe. */
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("formatMoney (grosze → złote)", () => {
  it.each([
    [0, "0,00 zł"],
    [5, "0,05 zł"],
    [123456, "1234,56 zł"], // polska norma: separator tysięcy dopiero od 5 cyfr
    [1234567, "12 345,67 zł"],
    [-9900, "-99,00 zł"],
  ])("%i gr → %s", (gr, expected) => {
    expect(plain(formatMoney(gr))).toBe(expected);
  });

  it("odrzuca ułamki groszy (kwoty zawsze w liczbach całkowitych)", () => {
    expect(() => formatMoney(10.5)).toThrow(RangeError);
  });
});

describe("czas – zawsze strefa Europe/Warsaw, niezależnie od strefy serwera", () => {
  it("zmiana czasu na letni (29.03.2026, 02:00 → 03:00)", () => {
    expect(plain(formatDateTime("2026-03-29T00:30:00Z"))).toBe("29 marca 2026 01:30");
    expect(plain(formatDateTime("2026-03-29T01:30:00Z"))).toBe("29 marca 2026 03:30");
  });

  it("zmiana czasu na zimowy (25.10.2026)", () => {
    expect(plain(formatDateTime("2026-10-25T00:30:00Z"))).toBe("25 października 2026 02:30");
    expect(plain(formatDateTime("2026-10-25T01:30:00Z"))).toBe("25 października 2026 02:30");
  });

  it("północ UTC to już następny dzień w Polsce (data bez godziny)", () => {
    expect(formatDate("2026-12-31T23:30:00Z")).toBe("piątek, 1 stycznia 2027");
  });
});

describe("formatTimeRange (godziny zlecenia)", () => {
  it("bez czasu trwania – sama godzina startu w strefie Europe/Warsaw", () => {
    expect(formatTimeRange("2026-06-01T08:00:00Z", null)).toBe("10:00");
  });

  it("z czasem trwania – zakres start–koniec", () => {
    expect(formatTimeRange("2026-06-01T08:00:00Z", 90)).toBe("10:00–11:30");
  });

  it("koniec liczony na osi UTC – zmiana czasu na letni nie przesuwa go o godzinę", () => {
    // 00:30Z = 01:30 CET; +90 min = 02:00Z = 04:00 CEST (zegar przeskoczył 02:00 → 03:00).
    expect(formatTimeRange("2026-03-29T00:30:00Z", 90)).toBe("01:30–04:00");
  });

  it("niepoprawny czas trwania (0, ujemny, NaN) – sama godzina startu", () => {
    for (const d of [0, -30, Number.NaN]) {
      expect(formatTimeRange("2026-06-01T08:00:00Z", d), String(d)).toBe("10:00");
    }
  });
});

describe("formatDateInSentence (data w zdaniu)", () => {
  it("bez dnia tygodnia, miesiąc w dopełniaczu, strefa Europe/Warsaw", () => {
    expect(formatDateInSentence("2026-11-21T10:00:00Z")).toBe("21 listopada 2026");
    expect(formatDateInSentence("2026-12-31T23:30:00Z")).toBe("1 stycznia 2027");
  });
});
