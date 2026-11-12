/**
 * Bezpieczny cel przekierowania po zalogowaniu (`?dalej=`). Przyjmujemy wyłącznie ścieżki
 * wewnątrz aplikacji – inaczej link `…/logowanie?dalej=https://zla-strona.pl` po zalogowaniu
 * wysłałby ofiarę na stronę oszusta („open redirect”).
 */
export function safeNext(value: string | null | undefined, fallback = "/"): string {
  if (!value?.startsWith("/")) return fallback;
  // "//host" i "/\host" przeglądarki traktują jak adres innej domeny.
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  // Znaki sterujące (np. tabulator, nowa linia) bywają usuwane przez przeglądarkę → "//".
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  try {
    const base = "http://cleanflow.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
