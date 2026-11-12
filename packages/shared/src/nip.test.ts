import { describe, expect, it } from "vitest";
import { isValidNip, normalizeNip } from "./nip.js";

describe("normalizeNip", () => {
  it("usuwa spacje, myślniki i prefiks PL", () => {
    expect(normalizeNip(" PL 526-025-02-74 ")).toBe("5260250274");
  });
});

describe("isValidNip", () => {
  it.each(["5260250274", "526-025-02-74", "PL5260250274", "526 025 02 74"])(
    "akceptuje poprawny NIP: %s",
    (nip) => {
      expect(isValidNip(nip)).toBe(true);
    },
  );

  it.each([
    ["zła cyfra kontrolna", "5260250275"],
    ["za krótki", "526025027"],
    ["za długi", "52602502740"],
    ["litery", "52602502AB"],
    ["pusty", ""],
  ])("odrzuca: %s", (_opis, nip) => {
    expect(isValidNip(nip)).toBe(false);
  });

  it("odrzuca numer, dla którego suma kontrolna daje 10", () => {
    // 1 2 3 4 5 6 7 8 9 → 6+10+21+8+15+24+35+48+63 = 230, 230 % 11 = 10
    expect(isValidNip("1234567890")).toBe(false);
  });
});
