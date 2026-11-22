import { describe, expect, it } from "vitest";
import { secondsToWarsawMidnight, warsawDay } from "./registry.service.js";

/** Doba rejestru MF liczy się w Warszawie (limit do północy), niezależnie od strefy serwera. */
describe("warsawDay", () => {
  it("23:30 UTC zimą to już następny dzień w Warszawie", () => {
    expect(warsawDay(new Date("2026-11-22T23:30:00Z"))).toBe("2026-11-23");
  });

  it("22:30 UTC latem (CEST) to już następny dzień, a 21:30 UTC jeszcze nie", () => {
    expect(warsawDay(new Date("2026-07-10T22:30:00Z"))).toBe("2026-07-11");
    expect(warsawDay(new Date("2026-07-10T21:30:00Z"))).toBe("2026-07-10");
  });
});

describe("secondsToWarsawMidnight", () => {
  it("południe w Warszawie → 12 godzin", () => {
    expect(secondsToWarsawMidnight(new Date("2026-11-22T11:00:00Z"))).toBe(12 * 3600);
  });

  it("tuż przed północą → minimum 60 s (nie obiecujemy „za 0 sekund”)", () => {
    expect(secondsToWarsawMidnight(new Date("2026-11-22T22:59:50Z"))).toBe(60);
  });

  it("latem (CEST) liczy od czasu warszawskiego, nie UTC", () => {
    // 10:00 UTC = 12:00 CEST → 12 godzin do północy
    expect(secondsToWarsawMidnight(new Date("2026-07-10T10:00:00Z"))).toBe(12 * 3600);
  });
});
