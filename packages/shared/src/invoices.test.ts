import { describe, expect, it } from "vitest";
import {
  calculateInvoice,
  formatInvoiceNumber,
  INVOICE_LIMITS,
  invoiceLineSchema,
  invoicePeriodKey,
  isValidInvoicePattern,
  VAT_RATE_PERCENT,
  type InvoiceVatRate,
} from "./invoices.js";

/** Pomocnik: wiersz z ilością w jednostkach (np. 2.5 → 2500 tysięcznych) i ceną netto w groszach. */
const line = (quantity: number, unitPriceCents: number, vatRate: InvoiceVatRate = "23") => ({
  quantityMilli: Math.round(quantity * 1000),
  unitPriceCents,
  vatRate,
});

describe("calculateInvoice – metoda od netto, VAT liczony raz od sumy netto per stawka", () => {
  it("jedna pozycja 23%: 1 × 1000,00 zł → VAT 230,00 zł, brutto 1230,00 zł", () => {
    const r = calculateInvoice([line(1, 100_000)]);
    expect(r.lines).toEqual([{ netCents: 100_000 }]);
    expect(r.byRate).toEqual([
      { rate: "23", netCents: 100_000, vatCents: 23_000, grossCents: 123_000 },
    ]);
    expect([r.totalNetCents, r.totalVatCents, r.totalGrossCents]).toEqual([
      100_000, 23_000, 123_000,
    ]);
  });

  it("VAT liczony od SUMY per stawka, nie od każdego wiersza (3 × 0,33 zł przy 23%)", () => {
    // Od sumy: 99 gr × 23% = 22,77 → 23 gr. Od wierszy: 3 × round(7,59) = 3 × 8 = 24 gr.
    const r = calculateInvoice([line(1, 33), line(1, 33), line(1, 33)]);
    expect(r.totalNetCents).toBe(99);
    expect(r.totalVatCents).toBe(23);
    expect(r.totalGrossCents).toBe(122);
  });

  it.each([
    // [netto w gr, stawka, oczekiwany VAT w gr] – dokładnie połówki zaokrąglamy w górę (half-up)
    [50, "23", 12], // 11,5
    [50, "5", 3], // 2,5
    [10, "5", 1], // 0,5
    [9, "5", 0], // 0,45
    [100, "8", 8], // 8,0 bez zaokrąglenia
    [1, "23", 0], // 0,23
    [3, "23", 1], // 0,69
    [2, "23", 0], // 0,46
  ] as const)("netto %i gr, stawka %s procent → VAT %i gr", (net, rate, vat) => {
    expect(
      calculateInvoice([{ quantityMilli: 1000, unitPriceCents: net, vatRate: rate }]).totalVatCents,
    ).toBe(vat);
  });

  it.each([
    // [ilość, cena gr, oczekiwana wartość wiersza w gr]
    [2.5, 3333, 8333], // 8332,5 → w górę
    [0.333, 100, 33], // 33,3 → w dół
    [0.5, 1, 1], // 0,5 → w górę
    [12.5, 4000, 50_000],
    [1.001, 1000, 1001],
  ])("wartość wiersza: %d × %i gr = %i gr", (quantity, price, expected) => {
    expect(calculateInvoice([line(quantity, price)]).lines[0]?.netCents).toBe(expected);
  });

  it("stawki zw i 0 KR: VAT zawsze 0, brutto = netto", () => {
    const r = calculateInvoice([line(1, 10_000, "zw"), line(2, 5_000, "0 KR")]);
    expect(r.byRate).toEqual([
      { rate: "0 KR", netCents: 10_000, vatCents: 0, grossCents: 10_000 },
      { rate: "zw", netCents: 10_000, vatCents: 0, grossCents: 10_000 },
    ]);
    expect(r.totalVatCents).toBe(0);
  });

  it("kilka stawek: osobne sumy, kolejność wg listy stawek, sumy łączne się zgadzają", () => {
    const r = calculateInvoice([
      line(1, 100_000, "8"),
      line(1, 50_000, "23"),
      line(3, 10_000, "8"),
      line(1, 1_000, "zw"),
    ]);
    expect(r.byRate.map((b) => b.rate)).toEqual(["23", "8", "zw"]);
    expect(r.byRate).toEqual([
      { rate: "23", netCents: 50_000, vatCents: 11_500, grossCents: 61_500 },
      { rate: "8", netCents: 130_000, vatCents: 10_400, grossCents: 140_400 },
      { rate: "zw", netCents: 1_000, vatCents: 0, grossCents: 1_000 },
    ]);
    expect(r.totalNetCents).toBe(181_000);
    expect(r.totalVatCents).toBe(21_900);
    expect(r.totalGrossCents).toBe(202_900);
  });

  it("brak pozycji: same zera", () => {
    expect(calculateInvoice([])).toEqual({
      lines: [],
      byRate: [],
      totalNetCents: 0,
      totalVatCents: 0,
      totalGrossCents: 0,
    });
  });

  it("niezmienniki dla 2000 losowych faktur: brutto = netto + VAT, sumy per stawka = sumy łączne", () => {
    let seed = 20261123;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const rates = Object.keys(VAT_RATE_PERCENT) as InvoiceVatRate[];
    for (let i = 0; i < 2000; i++) {
      const lines = Array.from({ length: 1 + rnd(8) }, () => ({
        quantityMilli: 1 + rnd(50_000),
        unitPriceCents: rnd(2_000_000),
        vatRate: rates[rnd(rates.length)] ?? "23",
      }));
      const r = calculateInvoice(lines);
      expect(r.totalGrossCents).toBe(r.totalNetCents + r.totalVatCents);
      expect(r.lines.reduce((s, l) => s + l.netCents, 0)).toBe(r.totalNetCents);
      expect(r.byRate.reduce((s, b) => s + b.netCents, 0)).toBe(r.totalNetCents);
      expect(r.byRate.reduce((s, b) => s + b.vatCents, 0)).toBe(r.totalVatCents);
      for (const b of r.byRate) {
        expect(b.grossCents).toBe(b.netCents + b.vatCents);
        // VAT jest równy 23% (itd.) z netto z dokładnością do pół grosza
        const exact = (b.netCents * VAT_RATE_PERCENT[b.rate]) / 100;
        expect(Math.abs(b.vatCents - exact)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  describe("granice i błędne dane (nigdy po cichu zły wynik)", () => {
    it("wiersz powyżej limitu wartości → RangeError (iloczyn przekracza 2^53)", () => {
      const huge = {
        quantityMilli: INVOICE_LIMITS.maxQuantityMilli,
        unitPriceCents: INVOICE_LIMITS.maxUnitPriceCents,
        vatRate: "23" as const,
      };
      expect(() => calculateInvoice([huge])).toThrow(RangeError);
    });

    it("suma faktury powyżej limitu → RangeError (każdy wiersz osobno mieści się w limicie)", () => {
      const big = line(9, INVOICE_LIMITS.maxUnitPriceCents); // 900 000 000 gr netto
      expect(calculateInvoice([big]).totalNetCents).toBe(900_000_000);
      expect(() => calculateInvoice([big, big, big])).toThrow(RangeError);
    });

    it("dokładnie na limicie wiersza przechodzi, o grosz więcej nie", () => {
      const atLimit = line(10, INVOICE_LIMITS.maxUnitPriceCents); // 10 × 1 000 000 zł = limit
      expect(calculateInvoice([atLimit]).totalNetCents).toBe(INVOICE_LIMITS.maxLineNetCents);
      const over = {
        quantityMilli: 10_001,
        unitPriceCents: INVOICE_LIMITS.maxUnitPriceCents,
        vatRate: "zw" as const,
      };
      expect(() => calculateInvoice([over])).toThrow(RangeError);
    });

    it("zbyt wiele pozycji → RangeError", () => {
      const many = Array.from({ length: INVOICE_LIMITS.maxLines + 1 }, () => line(1, 1));
      expect(() => calculateInvoice(many)).toThrow(RangeError);
    });

    it.each([
      [
        "ilość ułamkowa (nie w tysięcznych)",
        { quantityMilli: 1.5, unitPriceCents: 100, vatRate: "23" },
      ],
      ["ilość zero", { quantityMilli: 0, unitPriceCents: 100, vatRate: "23" }],
      ["ilość ujemna", { quantityMilli: -1, unitPriceCents: 100, vatRate: "23" }],
      ["cena ułamkowa", { quantityMilli: 1000, unitPriceCents: 10.5, vatRate: "23" }],
      ["cena ujemna", { quantityMilli: 1000, unitPriceCents: -1, vatRate: "23" }],
      ["NaN", { quantityMilli: Number.NaN, unitPriceCents: 100, vatRate: "23" }],
      ["nieznana stawka", { quantityMilli: 1000, unitPriceCents: 100, vatRate: "7" }],
    ])("%s → RangeError", (_label, input) => {
      expect(() => calculateInvoice([input as never])).toThrow(RangeError);
    });
  });
});

describe("invoiceLineSchema", () => {
  const ok = {
    name: "Sprzątanie biura",
    unit: "usł.",
    quantityMilli: 1000,
    unitPriceCents: 100_000,
    vatRate: "23",
  };

  it("poprawna pozycja przechodzi; tekst jest przycinany, pusta jednostka znika", () => {
    expect(invoiceLineSchema.parse({ ...ok, name: "  Sprzątanie  ", unit: "  " })).toEqual({
      name: "Sprzątanie",
      unit: undefined,
      quantityMilli: 1000,
      unitPriceCents: 100_000,
      vatRate: "23",
    });
  });

  it.each([
    [{ name: "" }, "line_name_required"],
    [{ name: "x".repeat(513) }, "line_name_too_long"],
    [{ unit: "x".repeat(51) }, "line_unit_too_long"],
    [{ quantityMilli: 0 }, "quantity_invalid"],
    [{ quantityMilli: 1.5 }, "quantity_invalid"],
    [{ quantityMilli: INVOICE_LIMITS.maxQuantityMilli + 1 }, "quantity_too_large"],
    [{ unitPriceCents: -1 }, "unit_price_invalid"],
    [{ unitPriceCents: 1.5 }, "unit_price_invalid"],
    [{ unitPriceCents: INVOICE_LIMITS.maxUnitPriceCents + 1 }, "unit_price_too_large"],
    [{ vatRate: "7" }, "vat_rate_invalid"],
  ])("odrzuca %j z kodem %s", (patch, code) => {
    const r = invoiceLineSchema.safeParse({ ...ok, ...patch });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toContain(code);
  });
});

describe("numeracja: wzorzec, okres, format", () => {
  it.each([
    ["{N}", true],
    ["FV/{N}/{MM}/{RRRR}", true],
    ["{RRRR}/{MM}/{N}", true],
    ["FV {N}-{RRRR}", true],
    ["FV/ĄŻ/{N}", true],
    ["", false], // pusty
    ["FV/2026", false], // brak {N}
    ["{N}/{N}", false], // dwa razy {N}
    ["FV/{X}/{N}", false], // nieznany znacznik
    ["FV/{N", false], // niedomknięta klamra
    ["FV/}{N}", false], // zabłąkana klamra
    ["FV/{n}", false], // wielkość liter ma znaczenie
    [`FV/${"x".repeat(100)}/{N}`, false], // za długi
    ["FV\n{N}", false], // znak sterujący
  ])("isValidInvoicePattern(%j) = %s", (pattern, expected) => {
    expect(isValidInvoicePattern(pattern)).toBe(expected);
  });

  it.each([
    ["month", "2026-11-23", "2026-11"],
    ["month", "2026-01-01", "2026-01"],
    ["year", "2026-11-23", "2026"],
    ["none", "2026-11-23", ""],
  ] as const)("invoicePeriodKey(%s, %s) = %j", (reset, date, key) => {
    expect(invoicePeriodKey(reset, date)).toBe(key);
  });

  it.each([
    ["FV/{N}/{MM}/{RRRR}", 5, "2026-11-23", "FV/5/11/2026"],
    ["{RRRR}/{MM}/{N}", 123, "2026-01-05", "2026/01/123"],
    ["FV {N}", 1, "2026-12-31", "FV 1"],
  ])("formatInvoiceNumber(%j, %i, %s) = %j", (pattern, n, date, expected) => {
    expect(formatInvoiceNumber(pattern, n, date)).toBe(expected);
  });

  it("nieprawidłowe dane wejściowe → RangeError", () => {
    expect(() => formatInvoiceNumber("FV/{N}", 0, "2026-11-23")).toThrow(RangeError);
    expect(() => formatInvoiceNumber("FV/{N}", 1.5, "2026-11-23")).toThrow(RangeError);
    expect(() => formatInvoiceNumber("FV/{X}", 1, "2026-11-23")).toThrow(RangeError);
    expect(() => formatInvoiceNumber("FV/{N}", 1, "2026-02-30")).toThrow(RangeError);
    expect(() => formatInvoiceNumber("FV/{N}", 1, "23.11.2026")).toThrow(RangeError);
    expect(() => invoicePeriodKey("month", "2026-13-01")).toThrow(RangeError);
  });
});
