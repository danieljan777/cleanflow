import { describe, expect, it } from "vitest";
import { clientSchema, clientSiteSchema } from "./clients.js";

describe("clientSchema", () => {
  it("klient indywidualny – minimum danych", () => {
    const r = clientSchema.safeParse({ kind: "individual", name: "Jan Testowy" });
    expect(r.success).toBe(true);
  });

  it("klient firmowy z poprawnym NIP – normalizuje separatory", () => {
    const r = clientSchema.safeParse({
      kind: "company",
      name: "ACME sp. z o.o.",
      nip: "123-456-32-18",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.nip).toBe("1234563218");
  });

  it("klient indywidualny z NIP – odrzucony", () => {
    const r = clientSchema.safeParse({ kind: "individual", name: "Jan", nip: "1234563218" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("nip_only_for_company");
  });

  it("niepoprawna suma kontrolna NIP – odrzucona", () => {
    const r = clientSchema.safeParse({ kind: "company", name: "X", nip: "1234567890" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("nip_invalid");
  });

  it("pusta nazwa – odrzucona", () => {
    const r = clientSchema.safeParse({ kind: "individual", name: "   " });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("name_required");
  });

  it("nieznany kind – odrzucony", () => {
    const r = clientSchema.safeParse({ kind: "firma", name: "X" });
    expect(r.success).toBe(false);
  });

  it("pusty e-mail/telefon/notatki – traktowane jak brak (nie błąd)", () => {
    const r = clientSchema.safeParse({
      kind: "individual",
      name: "Jan",
      email: "",
      phone: "",
      notes: "",
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.email).toBeUndefined();
      expect(r.data.phone).toBeUndefined();
      expect(r.data.notes).toBeUndefined();
    }
  });

  it("niepoprawny e-mail – odrzucony", () => {
    const r = clientSchema.safeParse({ kind: "individual", name: "Jan", email: "nie-email" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("email_invalid");
  });

  it("e-mail zapisywany małymi literami", () => {
    const r = clientSchema.safeParse({ kind: "individual", name: "Jan", email: "Jan@Example.PL" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.email).toBe("jan@example.pl");
  });

  it("niepoprawny telefon – odrzucony", () => {
    const r = clientSchema.safeParse({ kind: "individual", name: "Jan", phone: "abc" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("phone_invalid");
  });
});

describe("clientSiteSchema", () => {
  it("obiekt – minimum danych", () => {
    const r = clientSiteSchema.safeParse({ label: "Biuro", address: "ul. Kwiatowa 5" });
    expect(r.success).toBe(true);
  });

  it("pusty label/adres – odrzucony", () => {
    expect(clientSiteSchema.safeParse({ label: "", address: "ul. X 1" }).success).toBe(false);
    expect(clientSiteSchema.safeParse({ label: "Biuro", address: "" }).success).toBe(false);
  });

  it("za długi adres – odrzucony", () => {
    const r = clientSiteSchema.safeParse({ label: "Biuro", address: "a".repeat(501) });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("address_too_long");
  });
});
