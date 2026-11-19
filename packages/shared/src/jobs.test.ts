import { describe, expect, it } from "vitest";
import { jobSchema } from "./jobs.js";

const CLIENT_ID = "01a1f0a8-bf71-7d31-83a1-feda15f481e4";
const VALID = { clientId: CLIENT_ID, priceCents: 10000 };

describe("jobSchema", () => {
  it("minimum danych – status „nowe”, checklista pusta", () => {
    const r = jobSchema.safeParse(VALID);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.status).toBe("nowe");
      expect(r.data.checklist).toEqual([]);
      expect(r.data.siteId).toBeUndefined();
    }
  });

  it("pełny zestaw danych – zachowuje kolejność i stan checklisty", () => {
    const r = jobSchema.safeParse({
      ...VALID,
      siteId: CLIENT_ID,
      employeeId: CLIENT_ID,
      serviceId: CLIENT_ID,
      status: "zaplanowane",
      scheduledAt: "2027-06-01T10:00:00+02:00",
      checklist: [
        { label: "Odkurzyć", done: false },
        { label: "Umyć podłogi", done: true },
      ],
      notes: "Klucze u sąsiada",
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.checklist).toEqual([
        { label: "Odkurzyć", done: false },
        { label: "Umyć podłogi", done: true },
      ]);
      expect(r.data.status).toBe("zaplanowane");
    }
  });

  it("niepoprawny clientId – odrzucony", () => {
    const r = jobSchema.safeParse({ ...VALID, clientId: "nie-uuid" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("client_id_invalid");
  });

  it("niepoprawny siteId – odrzucony", () => {
    const r = jobSchema.safeParse({ ...VALID, siteId: "nie-uuid" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("site_id_invalid");
  });

  it("pusty siteId/employeeId/serviceId – traktowane jak brak (nie błąd)", () => {
    const r = jobSchema.safeParse({ ...VALID, siteId: "", employeeId: "", serviceId: "" });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.siteId).toBeUndefined();
      expect(r.data.employeeId).toBeUndefined();
      expect(r.data.serviceId).toBeUndefined();
    }
  });

  it("nieznany status – odrzucony", () => {
    const r = jobSchema.safeParse({ ...VALID, status: "w_kosmosie" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("status_invalid");
  });

  it("ujemna cena – odrzucona", () => {
    const r = jobSchema.safeParse({ ...VALID, priceCents: -1 });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("price_invalid");
  });

  it("niepoprawny termin – odrzucony", () => {
    const r = jobSchema.safeParse({ ...VALID, scheduledAt: "jutro" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("scheduled_at_invalid");
  });

  it("pusta pozycja checklisty – odrzucona", () => {
    const r = jobSchema.safeParse({
      ...VALID,
      checklist: [
        { label: "Odkurzyć", done: false },
        { label: "   ", done: false },
      ],
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("checklist_item_required");
  });
});
