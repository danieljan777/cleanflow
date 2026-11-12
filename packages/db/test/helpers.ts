import { randomBytes } from "node:crypto";
import pg from "pg";
import { expect } from "vitest";
import { connectionFromEnv, type DbConnection, loadRootEnv } from "../src/env.js";
import { runMigrations } from "../src/migrate.js";
import { setupRoles } from "../src/setup-roles.js";

/**
 * Jednorazowa baza testowa w pełnym, produkcyjnym układzie ról:
 * admin tworzy bazę i role → owner uruchamia migracje → testy łączą się jako owner lub app.
 * Wymaga działającego `docker compose`.
 */
export interface TestDatabase {
  name: string;
  admin: DbConnection;
  owner: DbConnection;
  app: DbConnection;
  /** Usuwa bazę (WITH FORCE – zamyka pozostałe połączenia). Wywoływać w afterAll. */
  drop(): Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  loadRootEnv();
  const name = `cleanflow_test_${randomBytes(4).toString("hex")}`;
  const adminBase = connectionFromEnv("admin");
  const ownerBase = connectionFromEnv("owner");
  const appBase = connectionFromEnv("app");

  const adminClient = new pg.Client(adminBase);
  await adminClient.connect();
  try {
    await adminClient.query(`CREATE DATABASE ${adminClient.escapeIdentifier(name)}`);
  } finally {
    await adminClient.end();
  }

  const admin = { ...adminBase, database: name };
  const owner = { ...ownerBase, database: name };
  const app = { ...appBase, database: name };

  async function drop() {
    const c = new pg.Client(adminBase);
    await c.connect();
    try {
      await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(name)} WITH (FORCE)`);
    } finally {
      await c.end();
    }
  }

  try {
    await setupRoles(admin, owner, app);
    await runMigrations(owner);
  } catch (e) {
    // Nieudane przygotowanie nie może zostawić bazy na serwerze (afterAll nie dostanie jej nazwy).
    await drop();
    throw e;
  }

  return { name, admin, owner, app, drop };
}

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
