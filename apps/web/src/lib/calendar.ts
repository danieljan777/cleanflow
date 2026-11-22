import { TIME_ZONE } from "@/i18n/config";

/**
 * Klucz kalendarzowy "YYYY-MM-DD" (kolejność en-CA formatuje właśnie tak). Dwa różne światy:
 * - `dateKey(realDate)` zamienia PRAWDZIWY moment (np. `scheduledAt` z bazy, w UTC) na dzień
 *   kalendarzowy W WARSZAWIE – do tego trzeba Intl ze strefą czasową.
 * - Reszta funkcji (addDays/mondayOf/...) operuje na SAMYCH kluczach ("YYYY-MM-DD" bez
 *   znaczenia czasowego) przez Date zakotwiczony w UTC-południe – żadna strefa czasowa nie
 *   może przesunąć dnia w arytmetyce ani przy formatowaniu do wyświetlenia.
 */
const KEY_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function dateKey(d: Date | string): string {
  return KEY_FORMAT.format(new Date(d));
}

const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12));
}
/** Rok i miesiąc (1–12) z klucza "YYYY-MM…"; brakujące części → 1970 / styczeń. */
function yearMonth(key: string): [number, number] {
  const [y, m] = key.split("-").map(Number);
  return [y ?? 1970, m ?? 1];
}

export function toKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Waliduje klucz z query stringa (np. `?od=`) – nieprawidłowy/brakujący → `fallback`.
 * Samo dopasowanie regexu NIE wystarcza: "2026-13-99" ma poprawny KSZTAŁT, ale `Date.UTC`
 * po cichu "przelewa" nieprawidłowy miesiąc/dzień na inną, poprawną datę (bez NaN) – trzeba
 * sprawdzić, że sformatowany z powrotem klucz zgadza się z wejściem.
 */
export function safeDateKey(value: string | undefined, fallback: string): string {
  if (!value || !KEY_RE.test(value)) return fallback;
  const d = parseKey(value);
  if (Number.isNaN(d.getTime())) return fallback;
  const roundTrip = toKey(d);
  return roundTrip === value ? roundTrip : fallback;
}

export function todayKey(): string {
  return dateKey(new Date());
}

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setUTCDate(d.getUTCDate() + n);
  return toKey(d);
}

/** Przesuń dzień o `n` miesięcy (np. 2026-01 → 2026-12). */
export function addMonths(key: string, n: number): string {
  const [y, m] = yearMonth(key);
  const d = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  return toKey(d);
}

/** Poniedziałek tygodnia zawierający `key` (polska konwencja – tydzień zaczyna się w poniedziałek). */
export function mondayOf(key: string): string {
  const d = parseKey(key);
  const dow = d.getUTCDay(); // 0=niedziela...6=sobota
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + diff);
  return toKey(d);
}

const DAY_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});
const RANGE_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
});
const MONTH_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
});

/** Etykieta dnia do nagłówka kolumny, np. "pon., 17 lis". */
export function formatDayLabel(key: string): string {
  return DAY_FORMAT.format(parseKey(key));
}
/** Zakres tygodnia do nagłówka strony, np. "17–23 listopada 2026". */
export function formatWeekRange(mondayKey: string): string {
  const monday = parseKey(mondayKey);
  const sunday = parseKey(addDays(mondayKey, 6));
  const sameMonth = monday.getUTCMonth() === sunday.getUTCMonth();
  if (sameMonth) {
    return `${String(monday.getUTCDate())}–${RANGE_FORMAT.format(sunday)}`;
  }
  // MONTH_FORMAT łączy dzień+miesiąc (nie sam miesiąc) – inaczej Intl daje "listopad"
  // (mianownik) zamiast "listopada" (dopełniacz), bo o przypadku decyduje obecność dnia.
  return `${MONTH_FORMAT.format(monday)} – ${RANGE_FORMAT.format(sunday)}`;
}

const MONTH_LABEL_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

/** Etykieta miesiąca do nagłówka, np. „listopad 2026” (dla klucza „YYYY-MM” lub „YYYY-MM-DD”). */
export function formatMonthLabel(key: string): string {
  const [y, m] = yearMonth(key);
  return MONTH_LABEL_FORMAT.format(new Date(Date.UTC(y, m - 1, 1, 12)));
}

const DAY_LONG_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** Pełna data dnia z dnia tygodnia, np. „poniedziałek, 16 listopada 2026”. */
export function formatDayLong(key: string): string {
  return DAY_LONG_FORMAT.format(parseKey(key));
}

/**
 * Widoki kalendarza. W adresie zapisujemy je bez ogonków (`?view=dzien`); dawne zapisy
 * z ogonkami (`dzień`, `miesiąc`) nadal działają. Nieznana wartość = tydzień (domyślny).
 */
export type CalendarView = "dzien" | "tydzien" | "miesiac";

export function parseView(value: string | undefined): CalendarView {
  switch (value) {
    case "dzien":
    case "dzień":
      return "dzien";
    case "miesiac":
    case "miesiąc":
      return "miesiac";
    default:
      return "tydzien";
  }
}

/** „Poprzedni/następny” przesuwa dzień-kotwicę o jednostkę bieżącego widoku. */
export function shiftAnchor(view: CalendarView, key: string, direction: 1 | -1): string {
  if (view === "dzien") return addDays(key, direction);
  if (view === "tydzien") return addDays(key, 7 * direction);
  return addMonths(key, direction); // pierwszy dzień sąsiedniego miesiąca
}

/** 6 pełnych tygodni (42 dni) zaczynających się w poniedziałek tygodnia z 1. dniem miesiąca. */
export function monthGrid(key: string): { key: string; inMonth: boolean }[] {
  const month = key.slice(0, 7);
  const [y, m] = yearMonth(key);
  const start = mondayOf(toKey(new Date(Date.UTC(y, m - 1, 1, 12))));
  return Array.from({ length: 42 }, (_, i) => {
    const day = addDays(start, i);
    return { key: day, inMonth: day.startsWith(month) };
  });
}

/** Zakres dni (włącznie), który widok pokazuje – dokładnie to pobieramy z API. */
export function viewRange(view: CalendarView, key: string): { from: string; to: string } {
  if (view === "dzien") return { from: key, to: key };
  if (view === "tydzien") {
    const monday = mondayOf(key);
    return { from: monday, to: addDays(monday, 6) };
  }
  const grid = monthGrid(key);
  return { from: grid[0]?.key ?? key, to: grid[41]?.key ?? key };
}

/** Adres kalendarza. Domyślny widok (tydzień) i „dziś” (brak `key`) nie trafiają do URL-a. */
export function calendarHref(view: CalendarView, key?: string): string {
  const q = new URLSearchParams();
  if (view !== "tydzien") q.set("view", view);
  if (key) q.set("od", key);
  const s = q.toString();
  return s ? `/kalendarz?${s}` : "/kalendarz";
}
