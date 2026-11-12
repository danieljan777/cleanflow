import { describe, expect, it } from "vitest";
import { mfaReminder } from "./mfa-reminder";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const DAY = 86_400_000;
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const owner = (deadline: string | null, extra = {}) => ({
  enabled: false,
  required: true,
  deadline,
  blocked: false,
  ...extra,
});

describe("mfaReminder", () => {
  it.each([
    [9 * DAY, 9, false],
    [4 * DAY, 4, false],
    [3 * DAY, 3, true],
    [2.1 * DAY, 3, true],
    [1, 1, true],
  ])("termin za %d ms → zostało %d dni (pilne: %s)", (offset, days, urgent) => {
    expect(mfaReminder(owner(at(offset)), NOW)).toEqual({
      kind: "countdown",
      deadline: at(offset),
      daysLeft: days,
      urgent,
    });
  });

  it("blokada decyduje API (blocked), nie zegar przeglądarki", () => {
    expect(mfaReminder(owner(at(-DAY), { blocked: true }), NOW)).toEqual({ kind: "blocked" });
    // Termin minął wg zegara, ale API jeszcze nie blokuje → nadal tylko przypomnienie.
    expect(mfaReminder(owner(at(-1000)), NOW)).toMatchObject({ kind: "countdown", daysLeft: 1 });
  });

  it.each([
    ["2FA już włączone", owner(at(5 * DAY), { enabled: true })],
    ["brak obowiązku (inna rola, firma demo)", owner(null, { required: false })],
  ])("%s → nic", (_label, input) => {
    expect(mfaReminder(input, NOW)).toEqual({ kind: "none" });
  });
});
