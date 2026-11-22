import { randomBytes } from "node:crypto";
import pg from "pg";
import { connectionFromEnv, type DbConnection, loadRootEnv } from "./env.js";
import { runMigrations } from "./migrate.js";
import { type RoleCredentials, setupRoles } from "./setup-roles.js";

/**
 * Narzędzia WYŁĄCZNIE dla testów (import: `@cleanflow/db/testing`).
 *
 * Jednorazowa baza w pełnym, produkcyjnym układzie ról:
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

/**
 * Role (owner, app, cleanflow_auth) są wspólne dla całego serwera PostgreSQL – równoległe
 * `setupRoles` z kilku plików lub pakietów testów kończą się błędem „tuple concurrently updated”.
 * Blokada doradcza na bazie głównej (wspólnej dla wszystkich procesów) szereguje tylko ten etap;
 * migracje w osobnych bazach dalej biegną równolegle.
 */
async function withSetupLock<T>(adminBase: DbConnection, fn: () => Promise<T>): Promise<T> {
  const c = new pg.Client(adminBase);
  await c.connect();
  try {
    await c.query("select pg_advisory_lock(hashtext('cleanflow:test-setup-roles'))");
    return await fn();
  } finally {
    // Zamknięcie połączenia zwalnia blokadę także wtedy, gdy unlock się nie wykona.
    await c.end();
  }
}

/**
 * `setupRoles` pod blokadą doradczą na bazie GŁÓWNEJ. Blokady doradcze są per baza, a role są
 * wspólne dla serwera, więc blokada w bazie testowej nie szeregowałaby niczego. KAŻDE wywołanie
 * `setupRoles` w testach musi iść tędy: wywołanie bezpośrednie zderza się z `createTestDatabase`
 * z innych plików i pakietów („tuple concurrently updated”), a błąd trafia do przypadkowej ofiary.
 */
export async function setupRolesLocked(
  admin: DbConnection,
  owner: RoleCredentials,
  app: RoleCredentials,
): Promise<void> {
  loadRootEnv();
  await withSetupLock(connectionFromEnv("admin"), () => setupRoles(admin, owner, app));
}

export async function createTestDatabase(): Promise<TestDatabase> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("createTestDatabase nie może działać w środowisku produkcyjnym");
  }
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
    await setupRolesLocked(admin, owner, app);
    await runMigrations(owner);
  } catch (e) {
    // Nieudane przygotowanie nie może zostawić bazy na serwerze (afterAll nie dostanie jej nazwy).
    await drop();
    throw e;
  }

  return { name, admin, owner, app, drop };
}
