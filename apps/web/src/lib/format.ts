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
