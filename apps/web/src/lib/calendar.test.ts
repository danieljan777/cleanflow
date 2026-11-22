import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarHref,
  dateKey,
  formatDayLabel,
  formatDayLong,
  formatMonthLabel,
  formatWeekRange,
  mondayOf,
  monthGrid,
  parseView,
  safeDateKey,
  shiftAnchor,
  todayKey,
  viewRange,
} from "./calendar";

describe("parseView", () => {
  it.each([
    ["dzien", "dzien"],
    ["dzień", "dzien"], // dawny zapis z ogonkiem nadal działa
    ["miesiac", "miesiac"],
    ["miesiąc", "miesiac"],
    ["tydzien", "tydzien"],
    [undefined, "tydzien"],
    ["", "tydzien"],
    ["cokolwiek", "tydzien"],
  ] as const)("%j → %s", (input, expected) => {
    expect(parseView(input)).toBe(expected);
  });
});

describe("shiftAnchor (krok „poprzedni/następny” zależy od widoku)", () => {
  it("dzień: ±1 dzień", () => {
    expect(shiftAnchor("dzien", "2026-11-18", 1)).toBe("2026-11-19");
    expect(shiftAnchor("dzien", "2026-11-01", -1)).toBe("2026-10-31");
  });
  it("tydzień: ±7 dni", () => {
    expect(shiftAnchor("tydzien", "2026-11-18", -1)).toBe("2026-11-11");
    expect(shiftAnchor("tydzien", "2026-12-28", 1)).toBe("2027-01-04");
  });
  it("miesiąc: pierwszy dzień sąsiedniego miesiąca, także przez granicę roku", () => {
    expect(shiftAnchor("miesiac", "2026-11-18", 1)).toBe("2026-12-01");
    expect(shiftAnchor("miesiac", "2026-01-15", -1)).toBe("2025-12-01");
    expect(shiftAnchor("miesiac", "2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("monthGrid", () => {
  it("listopad 2026 (1. listopada to niedziela): 42 dni od poniedziałku 26 października", () => {
    const grid = monthGrid("2026-11-18");
    expect(grid).toHaveLength(42);
    expect(grid[0]).toEqual({ key: "2026-10-26", inMonth: false });
    expect(grid[6]).toEqual({ key: "2026-11-01", inMonth: true });
    expect(grid[41]).toEqual({ key: "2026-12-06", inMonth: false });
    expect(grid.filter((d) => d.inMonth)).toHaveLength(30);
  });
  it("miesiąc zaczynający się w poniedziałek nie ma dni z poprzedniego miesiąca na początku", () => {
    const grid = monthGrid("2027-02-10");
    expect(grid[0]).toEqual({ key: "2027-02-01", inMonth: true });
  });
});

describe("viewRange (dokładnie to, co widok pokazuje)", () => {
  it("dzień", () => {
    expect(viewRange("dzien", "2026-11-18")).toEqual({ from: "2026-11-18", to: "2026-11-18" });
  });
  it("tydzień: poniedziałek–niedziela", () => {
    expect(viewRange("tydzien", "2026-11-18")).toEqual({ from: "2026-11-16", to: "2026-11-22" });
  });
  it("miesiąc: cała siatka, razem z dniami sąsiednich miesięcy", () => {
    expect(viewRange("miesiac", "2026-11-18")).toEqual({ from: "2026-10-26", to: "2026-12-06" });
  });
});

describe("calendarHref", () => {
  it("domyślny widok i „dziś” dają czysty adres", () => {
    expect(calendarHref("tydzien")).toBe("/kalendarz");
  });
  it("tydzień z datą nie zapisuje widoku", () => {
    expect(calendarHref("tydzien", "2026-11-23")).toBe("/kalendarz?od=2026-11-23");
  });
  it("dzień i miesiąc zapisują widok (bez ogonków)", () => {
    expect(calendarHref("dzien")).toBe("/kalendarz?view=dzien");
    expect(calendarHref("miesiac", "2026-12-01")).toBe("/kalendarz?view=miesiac&od=2026-12-01");
  });
});

describe("formatMonthLabel / formatDayLong", () => {
  it("miesiąc w mianowniku z rokiem, bez dnia", () => {
    expect(formatMonthLabel("2026-11")).toBe("listopad 2026");
    expect(formatMonthLabel("2026-11-18")).toBe("listopad 2026");
  });
  it("pełna data z dniem tygodnia", () => {
    expect(formatDayLong("2026-11-16")).toBe("poniedziałek, 16 listopada 2026");
  });
});

describe("dateKey", () => {
  it("zamienia moment UTC na dzień kalendarzowy w Warszawie (CET/CEST)", () => {
    // 2026-11-17 22:30 UTC = 23:30 w Warszawie (CET, zima) – wciąż 17, nie 18.
    expect(dateKey("2026-11-17T22:30:00Z")).toBe("2026-11-17");
    // 23:30 UTC w listopadzie = 00:30 w Warszawie następnego dnia.
    expect(dateKey("2026-11-17T23:30:00Z")).toBe("2026-11-18");
  });
});

describe("mondayOf / addDays", () => {
  it("poniedziałek tygodnia dla każdego dnia tygodnia", () => {
    expect(mondayOf("2026-11-17")).toBe("2026-11-16"); // wtorek → poniedziałek tego tygodnia
    expect(mondayOf("2026-11-16")).toBe("2026-11-16"); // poniedziałek → ten sam dzień
    expect(mondayOf("2026-11-22")).toBe("2026-11-16"); // niedziela → poniedziałek TEGO tygodnia
  });

  it("addDays przechodzi przez granicę miesiąca i roku", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-11-16", 6)).toBe("2026-11-22");
    expect(addDays("2026-11-16", -1)).toBe("2026-11-15");
  });
});

describe("safeDateKey", () => {
  it("prawidłowy klucz przechodzi bez zmian", () => {
    expect(safeDateKey("2026-11-16", "x")).toBe("2026-11-16");
  });
  it.each([undefined, "", "nie-data", "2026-13-99", "2026-11-16T10:00:00Z", "<script>"])(
    "nieprawidłowe %j → fallback",
    (v) => {
      expect(safeDateKey(v, "2026-01-01")).toBe("2026-01-01");
    },
  );
});

describe("todayKey", () => {
  it("zwraca klucz w formacie YYYY-MM-DD", () => {
    expect(todayKey()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("formatDayLabel / formatWeekRange", () => {
  it("etykieta dnia zawiera dzień tygodnia i datę", () => {
    expect(formatDayLabel("2026-11-16")).toMatch(/pon.*16/i);
  });
  it("zakres w tym samym miesiącu", () => {
    expect(formatWeekRange("2026-11-16")).toBe("16–22 listopada 2026");
  });
  it("zakres na granicy miesiąca", () => {
    expect(formatWeekRange("2026-11-30")).toBe("30 listopada – 6 grudnia 2026");
  });
});
