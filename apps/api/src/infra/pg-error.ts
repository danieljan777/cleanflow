import pg from "pg";

/**
 * Błąd PostgreSQL z wyjątku. Drizzle opakowuje błąd sterownika (`DrizzleQueryError`), a właściwy
 * `pg.DatabaseError` (kod SQLSTATE, nazwa ograniczenia) jest w `cause`.
 */
export function pgErrorOf(e: unknown): pg.DatabaseError | undefined {
  if (e instanceof pg.DatabaseError) return e;
  const cause = (e as { cause?: unknown } | null)?.cause;
  return cause instanceof pg.DatabaseError ? cause : undefined;
}
