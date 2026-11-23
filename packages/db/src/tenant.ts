import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidTenantIdError extends Error {
  override name = "InvalidTenantIdError";
  constructor() {
    super("Nieprawidłowy identyfikator firmy (oczekiwano UUID)");
  }
}

type Db = NodePgDatabase<Record<string, unknown>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Transakcja przekazywana do `withTenant` – dla funkcji pomocniczych działających w kontekście firmy. */
export type TenantTx = Tx;

/**
 * Wykonuje `fn` w transakcji z kontekstem firmy – polityki RLS widzą wtedy wyłącznie jej dane.
 *
 * Kontekst jest ustawiany przez `set_config(..., true)` (odpowiednik SET LOCAL), więc znika
 * razem z końcem transakcji: połączenie wracające do puli nie „pamięta” poprzedniej firmy.
 * Każde zapytanie do danych firmy MUSI przechodzić przez tę funkcję – poza nią RLS zwraca 0 wierszy.
 */
export async function withTenant<T>(
  db: Db,
  tenantId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  // Walidacja przed wysłaniem czegokolwiek do bazy – błędny UUID to błąd programisty, nie danych.
  if (!UUID.test(tenantId)) throw new InvalidTenantIdError();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
