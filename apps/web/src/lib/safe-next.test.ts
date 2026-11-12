import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext – ochrona przed otwartym przekierowaniem", () => {
  it.each([
    ["/", "/"],
    ["/zlecenia", "/zlecenia"],
    ["/zlecenia?id=5#notatki", "/zlecenia?id=5#notatki"],
    ["/a/../b", "/b"],
  ])("ścieżka wewnętrzna %j → %j", (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });

  it.each([
    "https://zla-strona.pl",
    "//zla-strona.pl",
    "/\\zla-strona.pl",
    "\\\\zla-strona.pl",
    "javascript:alert(1)",
    "/\t/zla-strona.pl",
    "/\n/zla-strona.pl",
    "zlecenia",
    "",
    null,
    undefined,
  ])("%j → pulpit", (input) => {
    expect(safeNext(input)).toBe("/");
  });
});
