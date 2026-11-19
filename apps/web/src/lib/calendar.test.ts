import { describe, expect, it } from "vitest";
import {
  addDays,
  dateKey,
  formatDayLabel,
  formatWeekRange,
  mondayOf,
  safeDateKey,
  todayKey,
} from "./calendar";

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
