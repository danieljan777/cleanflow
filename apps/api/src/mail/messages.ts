/**
 * Teksty e-maili. Na start tylko polski; kolejne języki = kolejne pliki o tej samej strukturze
 * (typ `MailMessages` wymusza komplet kluczy). Zmienne w treści: {name}, {url}, {minutes}.
 */
export const pl = {
  passwordReset: {
    subject: "Ustaw nowe hasło do CleanFlow",
    text: [
      "Dzień dobry {name},",
      "",
      "otrzymaliśmy prośbę o ustawienie nowego hasła do Twojego konta w CleanFlow.",
      "Aby ustawić nowe hasło, otwórz link (ważny {minutes} minut, działa jeden raz):",
      "",
      "{url}",
      "",
      "Jeśli to nie Ty prosiłeś o zmianę hasła, zignoruj tę wiadomość – Twoje hasło się nie zmieni.",
      "",
      "Zespół CleanFlow",
    ].join("\n"),
  },
  passwordChanged: {
    subject: "Hasło do CleanFlow zostało zmienione",
    text: [
      "Dzień dobry {name},",
      "",
      "hasło do Twojego konta w CleanFlow zostało właśnie zmienione,",
      "a wszystkie inne urządzenia zostały wylogowane.",
      "",
      "Jeśli to nie Ty, natychmiast ustaw nowe hasło przez „Nie pamiętam hasła”: {url}",
      "",
      "Zespół CleanFlow",
    ].join("\n"),
  },
} as const;

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };
export type MailMessages = Shape<typeof pl>;

const catalogs: Record<string, MailMessages> = { pl };

export function mailMessages(locale: string | undefined): MailMessages {
  return (locale === undefined ? undefined : catalogs[locale]) ?? pl;
}

/** Podstawia {zmienne}; brak wartości zostawia znacznik bez zmian (widoczny w testach). */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => {
    const v = vars[k];
    return v === undefined ? m : String(v);
  });
}
