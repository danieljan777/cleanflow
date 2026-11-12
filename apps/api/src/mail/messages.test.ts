import { describe, expect, it } from "vitest";
import { fill, mailMessages, pl } from "./messages.js";

describe("teksty e-maili", () => {
  it("nieznany lub brak języka → polski", () => {
    expect(mailMessages("xx")).toBe(pl);
    expect(mailMessages(undefined)).toBe(pl);
  });

  it("fill podstawia zmienne; brakująca zostaje widoczna jako znacznik", () => {
    expect(fill("Cześć {name}, {minutes} min, {brak}", { name: "Ola", minutes: 30 })).toBe(
      "Cześć Ola, 30 min, {brak}",
    );
  });

  it("szablon resetu zawiera link i czas ważności", () => {
    const t = fill(pl.passwordReset.text, {
      name: "Ola",
      url: "https://x/#token=abc",
      minutes: 30,
    });
    expect(t).toContain("https://x/#token=abc");
    expect(t).toContain("30 minut");
    expect(t).not.toMatch(/\{\w+\}/);
  });
});
