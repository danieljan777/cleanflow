import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import pl from "../messages/pl.json";

/**
 * Każdy kod błędu, który API może zwrócić, i każdy kod błędu pola ze wspólnych schematów
 * musi mieć polskie tłumaczenie. Kody zbieramy z KODU ŹRÓDŁOWEGO – nowy kod bez tłumaczenia
 * wywraca ten test, zamiast pokazać użytkownikowi „auth.cos_tam”.
 */
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

/** Kody błędów API: "auth.xxx", "tenant.xxx", "validation.xxx" w apps/api/src. */
function apiErrorCodes(): string[] {
  const codes = new Set<string>();
  for (const file of sourceFiles(join(ROOT, "apps/api/src"))) {
    for (const m of readFileSync(file, "utf8").matchAll(
      /"((?:auth|tenant|validation|clients|registry|geocode|profile|invoices)\.[a-z_]+)"/g,
    )) {
      if (m[1]) codes.add(m[1]);
    }
  }
  return [...codes].sort();
}

/** Kody błędów pól: `error: "xxx"` oraz `name("prefix")` → prefix_required / prefix_too_long. */
function fieldErrorCodes(): string[] {
  const codes = new Set<string>();
  for (const file of sourceFiles(join(ROOT, "packages/shared/src"))) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/error: "([a-z_]+)"/g)) if (m[1]) codes.add(m[1]);
    // name("prefix") → prefix_required/too_long; requiredText("prefix", n) → to samo.
    for (const m of src.matchAll(/\b(?:name|requiredText)\("([a-z_]+)"/g)) {
      if (m[1]) codes.add(`${m[1]}_required`).add(`${m[1]}_too_long`);
    }
    // optionalText("prefix", n) → tylko prefix_too_long (pusty tekst nie jest błędem).
    for (const m of src.matchAll(/\boptionalText\("([a-z_]+)"/g)) {
      if (m[1]) codes.add(`${m[1]}_too_long`);
    }
  }
  return [...codes].sort();
}

function lookup(obj: unknown, path: string[]): unknown {
  return path.reduce<unknown>(
    (o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined),
    obj,
  );
}

describe("kompletność tłumaczeń (pl)", () => {
  const api = apiErrorCodes();
  const fields = fieldErrorCodes();

  it("zebrano kody z kodu źródłowego (zabezpieczenie przed pustą listą)", () => {
    expect(api.length).toBeGreaterThanOrEqual(15);
    expect(fields.length).toBeGreaterThanOrEqual(15);
    expect(api).toContain("auth.invalid_credentials");
    expect(fields).toContain("company_name_required");
  });

  it.each(api)("błąd API %s ma tłumaczenie errors.*", (code) => {
    const text = lookup(pl.errors, code.split("."));
    expect(typeof text, `brak messages/pl.json → errors.${code}`).toBe("string");
    expect(text).not.toBe("");
  });

  it.each(fields)("błąd pola %s ma tłumaczenie fieldErrors.*", (code) => {
    const text = lookup(pl.fieldErrors, [code]);
    expect(typeof text, `brak messages/pl.json → fieldErrors.${code}`).toBe("string");
    expect(text).not.toBe("");
  });
});
