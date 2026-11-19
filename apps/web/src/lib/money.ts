/**
 * Kwoty w formularzach są w ZŁOTYCH (łatwiej wpisać „15,50” niż „1550”); API i baza
 * przechowują grosze (liczba całkowita – bez błędów zaokrągleń zmiennoprzecinkowych).
 */
export function zlotyToGrosze(input: FormDataEntryValue | null): number | undefined {
  const s = typeof input === "string" ? input.trim() : "";
  if (s === "") return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return Number.NaN; // zod i tak odrzuci jako *_invalid
  return Math.round(n * 100);
}

export function groszeToZloty(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Puste pole = brak wartości (undefined); niepoprawna wartość przechodzi do zod jako NaN → błąd. */
export function parseOptionalInt(input: FormDataEntryValue | null): number | undefined {
  const s = typeof input === "string" ? input.trim() : "";
  if (s === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.trunc(n) : Number.NaN;
}
