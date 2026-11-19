/** Strony dostępne bez logowania. Wszystko inne wymaga sesji (domyślnie chronione). */
export const PUBLIC_PATHS = [
  "/",
  "/logowanie",
  "/rejestracja",
  "/nie-pamietam-hasla",
  "/ustaw-haslo",
  "/regulamin",
  "/polityka-prywatnosci",
] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Nazwy ciasteczka sesji (z HTTPS API używa prefiksu __Host-). */
export const SESSION_COOKIES = ["__Host-cf_session", "cf_session"] as const;

/** Adres logowania z powrotem do bieżącej strony po zalogowaniu. */
export function loginUrl(pathWithQuery: string): string {
  return pathWithQuery === "/"
    ? "/logowanie"
    : `/logowanie?dalej=${encodeURIComponent(pathWithQuery)}`;
}
