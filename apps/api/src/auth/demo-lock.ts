import { HttpStatus } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import { sql } from "drizzle-orm";
import type { DatabaseService } from "../infra/database.service.js";
import { ApiError } from "./errors.js";

/**
 * Konto demo (krok 10) jest współdzielone przez wielu testerów. Zmiana hasła, włączenie albo
 * wyłączenie 2FA i wylogowanie wszędzie zablokowałyby dostęp wszystkim kolejnym osobom do
 * następnego `pnpm db:seed-demo` – wywołujące te akcje endpointy odmawiają ich tu z góry.
 */
export async function isDemoTenant(db: DatabaseService, tenantId: string): Promise<boolean> {
  return withTenant(db.db, tenantId, async (tx) => {
    const r = await tx.execute<{ is_demo: boolean }>(
      sql`select is_demo from tenants where id = ${tenantId}`,
    );
    return r.rows[0]?.is_demo ?? false;
  });
}

export async function assertNotDemoTenant(db: DatabaseService, tenantId: string): Promise<void> {
  if (await isDemoTenant(db, tenantId))
    throw new ApiError(HttpStatus.FORBIDDEN, "auth.demo_locked");
}
