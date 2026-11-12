import { describe, expect, it } from "vitest";
import { readCookie } from "./cookies.js";

describe("readCookie", () => {
  it("odczytuje wskazane ciasteczko spośród wielu", () => {
    expect(readCookie("a=1; cf_session=abc; b=2", "cf_session")).toBe("abc");
  });

  it("nie myli nazw będących prefiksem innej", () => {
    expect(readCookie("xcf_session=zly; cf_session_old=zly", "cf_session")).toBeUndefined();
  });

  it("brak nagłówka, brak ciasteczka, uszkodzone kodowanie → undefined", () => {
    expect(readCookie(undefined, "cf_session")).toBeUndefined();
    expect(readCookie("a=1", "cf_session")).toBeUndefined();
    expect(readCookie("cf_session=%E0%A4%A", "cf_session")).toBeUndefined();
  });
});
