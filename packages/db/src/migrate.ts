import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/** Katalog z plikami SQL – ten sam poziom względem src/ i dist/. */
export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

/**
 * Stosuje wszystkie brakujące migracje. Bezpieczne do wielokrotnego uruchamiania:
 * drizzle zapisuje historię w tabeli drizzle.__drizzle_migrations i pomija wykonane pliki.
 */
export async function runMigrations(connection: pg.PoolConfig): Promise<void> {
  const pool = new pg.Pool({ ...connection, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await pool.end();
  }
}
