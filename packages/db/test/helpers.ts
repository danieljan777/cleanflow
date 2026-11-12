import pg from "pg";
import { expect } from "vitest";

export { createTestDatabase, type TestDatabase } from "../src/testing.js";

export const SQLSTATE = {
  CHECK_VIOLATION: "23514",
  UNIQUE_VIOLATION: "23505",
  INSUFFICIENT_PRIVILEGE: "42501",
} as const;

/** Oczekuje, że zapytanie zostanie odrzucone przez bazę z danym kodem SQLSTATE (i opcjonalnie ograniczeniem). */
export async function expectPgError(
  query: Promise<unknown>,
  code: string,
  constraint?: string,
): Promise<void> {
  const err: unknown = await query.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "zapytanie powinno zostać odrzucone").toBeInstanceOf(pg.DatabaseError);
  const dbErr = err as pg.DatabaseError;
  expect(dbErr.code, dbErr.message).toBe(code);
  if (constraint) expect(dbErr.constraint).toBe(constraint);
}
