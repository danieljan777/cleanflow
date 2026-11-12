import { getRequestConfig } from "next-intl/server";
import { DEFAULT_LOCALE, TIME_ZONE } from "./config";

/**
 * Konfiguracja tłumaczeń na żądanie. Na start tylko polski – bez prefiksu języka w adresie.
 * Kolejny język = nowy plik `messages/<kod>.json` + wybór języka (ustawienie osoby / ciasteczko).
 */
export default getRequestConfig(async () => {
  const locale = DEFAULT_LOCALE;
  const messages = (await import(`../../messages/${locale}.json`)) as {
    default: Record<string, unknown>;
  };
  return { locale, timeZone: TIME_ZONE, messages: messages.default };
});
