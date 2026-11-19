import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import type { ServiceInput } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import { ApiError } from "../auth/errors.js";
import { DatabaseService } from "../infra/database.service.js";

/**
 * Forma wiersza w bazie (snake_case). `tx.execute<T>()` wymaga, żeby `T` miał (niejawną)
 * sygnaturę indeksu – interfejsy jej nie mają, literały obiektowe mają (patrz `clients.service.ts`).
 */
interface ServiceRow {
  id: string;
  name: string;
  unit: string;
  base_price_cents: number;
  norm_minutes: number | null;
  default_checklist: string[];
  created_at: Date;
  updated_at: Date;
}

const SERVICE_COLUMNS = sql`id, name, unit, base_price_cents, norm_minutes, default_checklist, created_at, updated_at`;

/**
 * `sql` traktuje interpolowaną TABLICĘ jako listę wartości do połączenia przecinkami
 * (np. do `IN (...)`), nie jako pojedynczy parametr tablicowy – stąd ręczne budowanie
 * literału `ARRAY[...]` przez `sql.join`, zamiast `${checklist}::text[]`.
 */
function checklistLiteral(checklist: readonly string[]) {
  if (checklist.length === 0) return sql`'{}'::text[]`;
  return sql`ARRAY[${sql.join(
    checklist.map((item) => sql`${item}`),
    sql`, `,
  )}]::text[]`;
}

function toService(r: ServiceRow) {
  return {
    id: r.id,
    name: r.name,
    unit: r.unit,
    basePriceCents: r.base_price_cents,
    normMinutes: r.norm_minutes,
    defaultChecklist: r.default_checklist,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Katalog usług (Etap 2, krok 3). Izolacja firm przez RLS (migrations/0011). */
@Injectable()
export class ServicesService {
  constructor(private readonly db: DatabaseService) {}

  async create(tenantId: string, input: ServiceInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        unit: string;
        base_price_cents: number;
        norm_minutes: number | null;
        default_checklist: string[];
        created_at: Date;
        updated_at: Date;
      }>(sql`
        insert into services (tenant_id, name, unit, base_price_cents, norm_minutes, default_checklist)
        values (
          ${tenantId}, ${input.name}, ${input.unit}, ${input.basePriceCents},
          ${input.normMinutes ?? null}, ${checklistLiteral(input.defaultChecklist)}
        )
        returning ${SERVICE_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new Error("insert into services nie zwrócił wiersza");
      return toService(row);
    });
  }

  async list(tenantId: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        unit: string;
        base_price_cents: number;
        norm_minutes: number | null;
        default_checklist: string[];
        created_at: Date;
        updated_at: Date;
      }>(sql`select ${SERVICE_COLUMNS} from services order by name`);
      return r.rows.map(toService);
    });
  }

  async get(tenantId: string, id: string) {
    return withTenant(this.db.db, tenantId, (tx) => this.findOrThrow(tx, id).then(toService));
  }

  async update(tenantId: string, id: string, input: ServiceInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        unit: string;
        base_price_cents: number;
        norm_minutes: number | null;
        default_checklist: string[];
        created_at: Date;
        updated_at: Date;
      }>(sql`
        update services set
          name = ${input.name}, unit = ${input.unit}, base_price_cents = ${input.basePriceCents},
          norm_minutes = ${input.normMinutes ?? null},
          default_checklist = ${checklistLiteral(input.defaultChecklist)}
        where id = ${id}
        returning ${SERVICE_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "services.not_found");
      return toService(row);
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute(sql`delete from services where id = ${id}`);
      if (r.rowCount === 0) throw new ApiError(HttpStatus.NOT_FOUND, "services.not_found");
    });
  }

  /** Wewnętrzna: wiersz usługi w BIEŻĄCYM kontekście firmy albo 404 (RLS filtruje cudze). */
  private async findOrThrow(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    id: string,
  ): Promise<ServiceRow> {
    const r = await tx.execute<{
      id: string;
      name: string;
      unit: string;
      base_price_cents: number;
      norm_minutes: number | null;
      default_checklist: string[];
      created_at: Date;
      updated_at: Date;
    }>(sql`select ${SERVICE_COLUMNS} from services where id = ${id}`);
    const row = r.rows[0];
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "services.not_found");
    return row;
  }
}
