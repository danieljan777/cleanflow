/** Języki interfejsu. Kolejność = kolejność w przełączniku języka (gdy powstanie). */
export const LOCALES = ["pl"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "pl";

/** Czas w bazie jest w UTC; ludziom pokazujemy go zawsze w czasie polskim. */
export const TIME_ZONE = "Europe/Warsaw";
