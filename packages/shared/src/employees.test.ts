import { describe, expect, it } from "vitest";
import { employeeDocumentSchema, employeeSchema } from "./employees.js";

const VALID = {
  fullName: "Jan Testowy",
  employmentType: "zlecenie",
  rateType: "hourly",
  rateCents: 3000,
};

describe("employeeSchema", () => {
  it("minimum danych – aktywny domyślnie, listy puste", () => {
    const r = employeeSchema.safeParse(VALID);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.active).toBe(true);
      expect(r.data.qualifications).toEqual([]);
      expect(r.data.languages).toEqual([]);
    }
  });

  it("pełny zestaw danych – zachowuje kolejność kwalifikacji i języków", () => {
    const r = employeeSchema.safeParse({
      ...VALID,
      qualifications: ["praca na wysokości", "maszyny czyszczące"],
      languages: ["pl", "ua"],
      phone: "+48 600 100 200",
      email: "Jan@Example.PL",
      active: false,
      notes: "Dostępny od poniedziałku",
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.qualifications).toEqual(["praca na wysokości", "maszyny czyszczące"]);
      expect(r.data.languages).toEqual(["pl", "ua"]);
      expect(r.data.email).toBe("jan@example.pl");
      expect(r.data.active).toBe(false);
    }
  });

  it("pusta nazwa – odrzucona", () => {
    const r = employeeSchema.safeParse({ ...VALID, fullName: "   " });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("full_name_required");
  });

  it("nieznana forma zatrudnienia – odrzucona", () => {
    const r = employeeSchema.safeParse({ ...VALID, employmentType: "etat_kosmiczny" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("employment_type_invalid");
  });

  it("nieznany typ stawki – odrzucony", () => {
    const r = employeeSchema.safeParse({ ...VALID, rateType: "akord_abstrakcyjny" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("rate_type_invalid");
  });

  it("ujemna stawka – odrzucona", () => {
    const r = employeeSchema.safeParse({ ...VALID, rateCents: -1 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("rate_invalid");
  });

  it("niepoprawny e-mail – odrzucony", () => {
    const r = employeeSchema.safeParse({ ...VALID, email: "nie-email" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("email_invalid");
  });

  it("niepoprawny telefon – odrzucony", () => {
    const r = employeeSchema.safeParse({ ...VALID, phone: "abc" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("phone_invalid");
  });

  it("pusta pozycja kwalifikacji – odrzucona", () => {
    const r = employeeSchema.safeParse({ ...VALID, qualifications: ["X", "   "] });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("qualification_item_required");
  });

  it("za długa lista kwalifikacji – odrzucona", () => {
    const r = employeeSchema.safeParse({
      ...VALID,
      qualifications: Array.from({ length: 31 }, (_, i) => `Kwalifikacja ${String(i)}`),
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("qualifications_too_long");
  });
});

describe("employeeDocumentSchema", () => {
  it("minimum danych", () => {
    const r = employeeDocumentSchema.safeParse({
      label: "Badania lekarskie",
      expiresAt: "2027-01-01",
    });
    expect(r.success).toBe(true);
  });

  it("pusty label – odrzucony", () => {
    const r = employeeDocumentSchema.safeParse({ label: "   ", expiresAt: "2027-01-01" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("doc_label_required");
  });

  it("niepoprawna data – odrzucona", () => {
    const r = employeeDocumentSchema.safeParse({ label: "X", expiresAt: "31-12-2026" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("expires_at_invalid");
  });
});
