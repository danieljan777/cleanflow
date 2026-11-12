/**
 * Walidacja polskiego numeru NIP (10 cyfr, ostatnia to cyfra kontrolna).
 *
 * Algorytm: suma iloczynów pierwszych 9 cyfr i wag 6,5,7,2,3,4,5,6,7 modulo 11
 * musi być równa 10. cyfrze. Wynik 10 oznacza numer nieprawidłowy (taki NIP nie jest wydawany).
 */
const WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7] as const;

/** Usuwa spacje, myślniki i opcjonalny prefiks „PL” (format VAT UE). */
export function normalizeNip(input: string): string {
  return input.trim().toUpperCase().replace(/^PL/, "").replace(/[\s-]/g, "");
}

export function isValidNip(input: string): boolean {
  const nip = normalizeNip(input);
  if (!/^\d{10}$/.test(nip)) return false;

  const digits = Array.from(nip, Number);
  const sum = WEIGHTS.reduce((acc, weight, i) => acc + weight * (digits[i] ?? 0), 0);
  const control = sum % 11;

  return control !== 10 && control === digits[9];
}
