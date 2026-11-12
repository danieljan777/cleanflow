import type messages from "../../messages/pl.json";
import type { Locale } from "./config";

/**
 * Typowane tłumaczenia: klucz spoza `messages/pl.json` to błąd kompilacji,
 * a nie pusty napis na ekranie.
 */
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
