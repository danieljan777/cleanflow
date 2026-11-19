import { describe, expect, it } from "vitest";
import { serviceSchema } from "./services.js";

const VALID = { name: "Mycie okien", unit: "okno", basePriceCents: 1500 };

describe("serviceSchema", () => {
  it("minimum danych – norma i checklista opcjonalne", () => {
    const r = serviceSchema.safeParse(VALID);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.normMinutes).toBeUndefined();
      expect(r.data.defaultChecklist).toEqual([]);
    }
  });

  it("pełny zestaw danych – zachowuje kolejność checklisty", () => {
    const r = serviceSchema.safeParse({
      name: "Sprzątanie biura",
      unit: "godzina",
      basePriceCents: 8000,
      normMinutes: 120,
      defaultChecklist: ["Odkurzyć", "Umyć podłogi", "Opróżnić kosze"],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.defaultChecklist).toEqual(["Odkurzyć", "Umyć podłogi", "Opróżnić kosze"]);
    }
  });

  it("normMinutes null (pole nieobecne w formularzu) – traktowane jak brak", () => {
    const r = serviceSchema.safeParse({ ...VALID, normMinutes: null });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.normMinutes).toBeUndefined();
  });

  it("pusta nazwa – odrzucona", () => {
    const r = serviceSchema.safeParse({ ...VALID, name: "   " });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("name_required");
  });

  it("nieznana jednostka – odrzucona", () => {
    const r = serviceSchema.safeParse({ ...VALID, unit: "litr" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("unit_invalid");
  });

  it("ujemna cena – odrzucona", () => {
    const r = serviceSchema.safeParse({ ...VALID, basePriceCents: -1 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("base_price_invalid");
  });

  it("cena niecałkowita – odrzucona", () => {
    const r = serviceSchema.safeParse({ ...VALID, basePriceCents: 10.5 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("base_price_invalid");
  });

  it("norma czasowa = 0 lub ujemna – odrzucona", () => {
    expect(serviceSchema.safeParse({ ...VALID, normMinutes: 0 }).success).toBe(false);
    expect(serviceSchema.safeParse({ ...VALID, normMinutes: -5 }).success).toBe(false);
  });

  it("pusta pozycja checklisty – odrzucona", () => {
    const r = serviceSchema.safeParse({ ...VALID, defaultChecklist: ["Odkurzyć", "   "] });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("checklist_item_required");
  });

  it("za długa lista czynności – odrzucona", () => {
    const r = serviceSchema.safeParse({
      ...VALID,
      defaultChecklist: Array.from({ length: 51 }, (_, i) => `Krok ${String(i)}`),
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("checklist_too_long");
  });
});
