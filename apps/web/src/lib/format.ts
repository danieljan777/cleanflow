import { TIME_ZONE } from "@/i18n/config";

/**
 * Formatowanie dla ludzi. Kwoty w bazie i API są w GROSZACH (liczby całkowite – bez błędów
 * zaokrągleń), czas w UTC; tu zamieniamy je na zapis polski i czas warszawski.
 */
const money = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" });

export function formatMoney(grosze: number): string {
  if (!Number.isSafeInteger(grosze)) throw new RangeError("Kwota musi być liczbą całkowitą groszy");
  return money.format(grosze / 100);
}

const dateTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const dateOnly = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export const formatDateTime = (d: Date | string) => dateTime.format(new Date(d));
export const formatDate = (d: Date | string) => dateOnly.format(new Date(d));

/**
 * Data bez dnia tygodnia („21 listopada 2026”) – do wstawiania w zdania („do …”, „minął …”).
 * Nazwa dnia tygodnia z Intl jest w mianowniku („sobota”), co w zdaniu brzmi źle.
 */
const dateInSentence = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
});
export const formatDateInSentence = (d: Date | string) => dateInSentence.format(new Date(d));

const timeOnly = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * Godzina rozpoczęcia albo – gdy znany jest czas trwania – zakres „10:00–11:30”.
 * Koniec = start + minuty na osi UTC (nie na zegarze ściennym), więc zlecenie przechodzące
 * przez zmianę czasu ma poprawny koniec. Brak lub niepoprawny czas trwania → sama godzina startu.
 */
export function formatTimeRange(startIso: string, durationMinutes: number | null): string {
  const start = new Date(startIso);
  const from = timeOnly.format(start);
  if (durationMinutes === null || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return from;
  }
  return `${from}–${timeOnly.format(new Date(start.getTime() + durationMinutes * 60_000))}`;
}
