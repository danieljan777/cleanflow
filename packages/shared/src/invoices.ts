import { z } from "zod";

/**
 * Faktury (Etap 3, krok 11b): stałe, walidacja pozycji, liczenie VAT i numeracja.
 *
 * Źródła: docs/faktury-projekt.md (struktura FA(3), sekcja 7 – wyniki spike'a KSeF). Kwoty są w GROSZACH
 * (liczby całkowite), ilości w TYSIĘCZNYCH jednostki (2,5 godz. = 2500) – żadnych liczb zmiennoprzecinkowych.
 * KSeF NIE sprawdza arytmetyki faktury, więc poprawność kwot jest w całości po naszej stronie.
 */

export const INVOICE_KINDS = ["VAT"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export const INVOICE_STATUSES = ["draft", "issued"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** Stawki jak w polu `P_12` FA(3): `0 KR` = 0% w kraju (bez WDT i eksportu), `zw` = zwolnione. */
export const INVOICE_VAT_RATES = ["23", "8", "5", "0 KR", "zw"] as const;
export type InvoiceVatRate = (typeof INVOICE_VAT_RATES)[number];

export const VAT_RATE_PERCENT: Readonly<Record<InvoiceVatRate, number>> = {
  "23": 23,
  "8": 8,
  "5": 5,
  "0 KR": 0,
  zw: 0,
};

/** Status sprzedawcy: `exempt` = zwolnienie podmiotowe z VAT (art. 113 ustawy). */
export const SELLER_VAT_STATUSES = ["active", "exempt"] as const;
export type SellerVatStatus = (typeof SELLER_VAT_STATUSES)[number];

/** Kiedy numeracja zaczyna się od 1: co miesiąc, co rok albo nigdy. */
export const INVOICE_RESET_PERIODS = ["month", "year", "none"] as const;
export type InvoiceResetPeriod = (typeof INVOICE_RESET_PERIODS)[number];

/** Forma płatności jak w FA(3): 1 gotówka, 2 karta, 3 bon, 4 czek, 5 kredyt, 6 przelew, 7 mobilna. */
export const INVOICE_PAYMENT_FORMS = [1, 2, 3, 4, 5, 6, 7] as const;
export type InvoicePaymentForm = (typeof INVOICE_PAYMENT_FORMS)[number];

/**
 * Limity chronią przed przepełnieniem kolumn `integer` i błędami precyzji:
 * wartość wiersza ≤ 10 mln zł, suma brutto faktury ≤ 20 mln zł.
 */
export const INVOICE_LIMITS = {
  maxLines: 100,
  maxQuantityMilli: 100_000_000,
  maxUnitPriceCents: 100_000_000,
  maxLineNetCents: 1_000_000_000,
  maxTotalCents: 2_000_000_000,
} as const;

export interface InvoiceLineAmountsInput {
  /** Ilość w tysięcznych jednostki (całkowita, ≥ 1). */
  quantityMilli: number;
  /** Cena jednostkowa netto w groszach (całkowita, ≥ 0). */
  unitPriceCents: number;
  vatRate: InvoiceVatRate;
}

export interface InvoiceRateTotals {
  rate: InvoiceVatRate;
  netCents: number;
  vatCents: number;
  grossCents: number;
}

export interface InvoiceTotals {
  /** Wartość netto każdego wiersza (kolejność jak na wejściu). */
  lines: { netCents: number }[];
  /** Sumy per stawka (kolejność jak w `INVOICE_VAT_RATES`, tylko stawki występujące na fakturze). */
  byRate: InvoiceRateTotals[];
  totalNetCents: number;
  totalVatCents: number;
  /** To trafia do pola `P_15` FA(3) (należność ogółem). */
  totalGrossCents: number;
}

/** Dzielenie całkowite z zaokrągleniem „połówki od zera” (half-up dla wartości dodatnich); `d` > 0. */
function divRoundHalfUp(n: bigint, d: bigint): bigint {
  const abs = n < 0n ? -n : n;
  const q = (abs * 2n + d) / (2n * d);
  return n < 0n ? -q : q;
}

function assertLineInput(line: InvoiceLineAmountsInput): void {
  const { quantityMilli, unitPriceCents, vatRate } = line;
  if (
    !Number.isInteger(quantityMilli) ||
    quantityMilli < 1 ||
    quantityMilli > INVOICE_LIMITS.maxQuantityMilli
  ) {
    throw new RangeError(`Nieprawidłowa ilość (tysięczne): ${String(quantityMilli)}`);
  }
  if (
    !Number.isInteger(unitPriceCents) ||
    unitPriceCents < 0 ||
    unitPriceCents > INVOICE_LIMITS.maxUnitPriceCents
  ) {
    throw new RangeError(`Nieprawidłowa cena jednostkowa (grosze): ${String(unitPriceCents)}`);
  }
  if (!(INVOICE_VAT_RATES as readonly string[]).includes(vatRate)) {
    throw new RangeError(`Nieprawidłowa stawka VAT: ${vatRate}`);
  }
}

/**
 * Liczy kwoty faktury METODĄ OD NETTO:
 * 1. wartość wiersza = ilość × cena netto, zaokrąglona do grosza (połówki w górę),
 * 2. netto sumujemy PER STAWKĘ,
 * 3. VAT liczymy RAZ od sumy netto danej stawki (nie od każdego wiersza), zaokrąglając do grosza,
 * 4. brutto = netto + VAT.
 *
 * Stawki `zw` i `0 KR` mają VAT równy 0. Reguła jest w jednym miejscu, bo wybór metody i zaokrągleń
 * wymaga potwierdzenia księgowego (docs/faktury-projekt.md, sekcja 3): zmiana decyzji = zmiana tej funkcji.
 * Wszystkie niepoprawne dane i przekroczenia limitów kończą się `RangeError`, nigdy cicho złym wynikiem.
 */
export function calculateInvoice(lines: readonly InvoiceLineAmountsInput[]): InvoiceTotals {
  if (lines.length > INVOICE_LIMITS.maxLines) {
    throw new RangeError(
      `Zbyt wiele pozycji: ${String(lines.length)} (limit ${String(INVOICE_LIMITS.maxLines)})`,
    );
  }
  const netPerRate = new Map<InvoiceVatRate, bigint>();
  const lineTotals = lines.map((line) => {
    assertLineInput(line);
    const net = divRoundHalfUp(BigInt(line.quantityMilli) * BigInt(line.unitPriceCents), 1000n);
    if (net > BigInt(INVOICE_LIMITS.maxLineNetCents)) {
      throw new RangeError(
        `Wartość pozycji przekracza limit ${String(INVOICE_LIMITS.maxLineNetCents)} gr`,
      );
    }
    netPerRate.set(line.vatRate, (netPerRate.get(line.vatRate) ?? 0n) + net);
    return { netCents: Number(net) };
  });

  const byRate: InvoiceRateTotals[] = [];
  for (const rate of INVOICE_VAT_RATES) {
    const net = netPerRate.get(rate);
    if (net === undefined) continue;
    const vat = divRoundHalfUp(net * BigInt(VAT_RATE_PERCENT[rate]), 100n);
    byRate.push({
      rate,
      netCents: Number(net),
      vatCents: Number(vat),
      grossCents: Number(net + vat),
    });
  }

  const totalNetCents = byRate.reduce((s, b) => s + b.netCents, 0);
  const totalVatCents = byRate.reduce((s, b) => s + b.vatCents, 0);
  const totalGrossCents = totalNetCents + totalVatCents;
  if (totalGrossCents > INVOICE_LIMITS.maxTotalCents) {
    throw new RangeError(
      `Suma faktury przekracza limit ${String(INVOICE_LIMITS.maxTotalCents)} gr`,
    );
  }
  return { lines: lineTotals, byRate, totalNetCents, totalVatCents, totalGrossCents };
}

const requiredText = (prefix: string, max: number) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(max, { error: `${prefix}_too_long` });

/** Pozycja faktury (dane wejściowe API/formularza). Nazwa do 512 znaków (limit `P_7` w FA(3)). */
export const invoiceLineSchema = z.object({
  name: requiredText("line_name", 512),
  unit: z
    .string()
    .trim()
    .max(50, { error: "line_unit_too_long" })
    .optional()
    .transform((v) => (v === undefined || v === "" ? undefined : v)),
  quantityMilli: z
    .number({ error: "quantity_invalid" })
    .int({ error: "quantity_invalid" })
    .min(1, { error: "quantity_invalid" })
    .max(INVOICE_LIMITS.maxQuantityMilli, { error: "quantity_too_large" }),
  unitPriceCents: z
    .number({ error: "unit_price_invalid" })
    .int({ error: "unit_price_invalid" })
    .min(0, { error: "unit_price_invalid" })
    .max(INVOICE_LIMITS.maxUnitPriceCents, { error: "unit_price_too_large" }),
  vatRate: z.enum(INVOICE_VAT_RATES, { error: "vat_rate_invalid" }),
});
export type InvoiceLineInput = z.infer<typeof invoiceLineSchema>;

/**
 * Wzorzec numeru faktury. Znaczniki: `{N}` (numer kolejny, dokładnie raz), `{MM}` (miesiąc, 2 cyfry),
 * `{RRRR}` (rok). Reszta to zwykły tekst bez klamr i znaków sterujących. FA(3) nie narzuca formatu `P_2`.
 */
export function isValidInvoicePattern(pattern: string): boolean {
  if (pattern.length < 3 || pattern.length > 100) return false;
  if (pattern.split("{N}").length !== 2) return false;
  const rest = pattern.replaceAll("{N}", "").replaceAll("{MM}", "").replaceAll("{RRRR}", "");
  return !/[{}\p{C}]/u.test(rest);
}

/** Rozkłada datę kalendarzową `RRRR-MM-DD` (bez strefy czasowej) i sprawdza, czy istnieje. */
function parseIssueDate(issueDate: string): { year: string; month: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(issueDate);
  const [, year, month, day] = m ?? [];
  if (year === undefined || month === undefined || day === undefined) {
    throw new RangeError(`Nieprawidłowa data (oczekiwano RRRR-MM-DD): ${issueDate}`);
  }
  const probe = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    probe.getUTCFullYear() !== Number(year) ||
    probe.getUTCMonth() !== Number(month) - 1 ||
    probe.getUTCDate() !== Number(day)
  ) {
    throw new RangeError(`Nieistniejąca data: ${issueDate}`);
  }
  return { year, month };
}

/** Klucz licznika numeracji dla daty wystawienia: `RRRR-MM`, `RRRR` albo pusty (brak zerowania). */
export function invoicePeriodKey(reset: InvoiceResetPeriod, issueDate: string): string {
  const { year, month } = parseIssueDate(issueDate);
  if (reset === "month") return `${year}-${month}`;
  if (reset === "year") return year;
  return "";
}

/** Składa numer faktury ze wzorca, numeru kolejnego i daty wystawienia. */
export function formatInvoiceNumber(pattern: string, counter: number, issueDate: string): string {
  if (!isValidInvoicePattern(pattern))
    throw new RangeError(`Nieprawidłowy wzorzec numeru: ${pattern}`);
  if (!Number.isSafeInteger(counter) || counter < 1) {
    throw new RangeError(`Numer kolejny musi być liczbą całkowitą ≥ 1: ${String(counter)}`);
  }
  const { year, month } = parseIssueDate(issueDate);
  return pattern
    .replaceAll("{N}", String(counter))
    .replaceAll("{MM}", month)
    .replaceAll("{RRRR}", year);
}
