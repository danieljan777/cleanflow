import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import type { JobInput } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import { ApiError } from "../auth/errors.js";
import { DatabaseService } from "../infra/database.service.js";

type Tx = Parameters<Parameters<typeof withTenant>[2]>[0];

/**
 * Forma wiersza w bazie (snake_case). `tx.execute<T>()` wymaga, żeby `T` miał (niejawną)
 * sygnaturę indeksu – interfejsy jej nie mają, literały obiektowe mają (patrz `clients.service.ts`).
 * `client_name` jest dołączony przez JOIN (wygodniejsze niż osobne zapytanie per wiersz listy).
 */
interface JobRow {
  id: string;
  client_id: string;
  client_name: string;
  site_id: string | null;
  employee_id: string | null;
  service_id: string | null;
  status: string;
  scheduled_at: Date | null;
  duration_minutes: number | null;
  price_cents: number;
  checklist: { label: string; done: boolean }[];
  notes: string | null;
  created_at: Date;
  updated_at: Date;
  conflict_ids: string[];
}

/**
 * Zakończone/rozliczone zlecenia nie biorą udziału w kolizjach – historia nie generuje szumu.
 * Parametry (a nie sklejony tekst), bo to wartości z kodu wstawiane do zapytania.
 */
const CLOSED_STATUSES = ["zakonczone", "rozliczone"] as const;
const closedStatusesSql = sql.join(
  CLOSED_STATUSES.map((s) => sql`${s}`),
  sql`, `,
);

/**
 * Kolizje ekip (Etap 2, krok 8c): ID INNYCH zleceń tego samego pracownika, których przedział
 * `[start, start + czas)` nachodzi na przedział bieżącego. Przedziały są półotwarte – koniec jednego
 * równy początkowi drugiego NIE jest kolizją. Liczone przy ODCZYCIE, więc edycja zlecenia A od
 * razu zmienia wynik dla B (nic nie trzeba odświeżać). Zlecenie bez pracownika, terminu albo
 * czasu trwania nie ma kolizji: NULL w porównaniu daje NULL, a `o.employee_id = jobs.employee_id`
 * z NULL-em nigdy nie jest prawdą. Podzapytanie działa w kontekście firmy (RLS), więc widzi tylko
 * zlecenia bieżącej firmy; indeks `jobs_employee_id_idx` zawęża skan do jednego pracownika.
 * `jobs` w warunkach to alias zewnętrznego wiersza (także w `inserted`/`updated` z CTE).
 */
const CONFLICT_IDS = sql`coalesce((
  select array_agg(o.id::text order by o.scheduled_at, o.id)
  from jobs o
  where o.id <> jobs.id
    and o.employee_id = jobs.employee_id
    and o.status not in (${closedStatusesSql})
    and jobs.status not in (${closedStatusesSql})
    and o.scheduled_at < jobs.scheduled_at + make_interval(mins => jobs.duration_minutes)
    and jobs.scheduled_at < o.scheduled_at + make_interval(mins => o.duration_minutes)
), '{}') as conflict_ids`;

const JOB_COLUMNS = sql`jobs.id, jobs.client_id, clients.name as client_name, jobs.site_id, jobs.employee_id, jobs.service_id, jobs.status, jobs.scheduled_at, jobs.duration_minutes, jobs.price_cents, jobs.checklist, jobs.notes, jobs.created_at, jobs.updated_at, ${CONFLICT_IDS}`;
const JOB_FROM = sql`from jobs join clients on clients.id = jobs.client_id`;

function toJob(r: JobRow) {
  return {
    id: r.id,
    clientId: r.client_id,
    clientName: r.client_name,
    siteId: r.site_id,
    employeeId: r.employee_id,
    serviceId: r.service_id,
    status: r.status,
    scheduledAt: r.scheduled_at,
    durationMinutes: r.duration_minutes,
    priceCents: r.price_cents,
    checklist: r.checklist,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    conflictIds: r.conflict_ids,
  };
}

function checklistLiteral(items: readonly { label: string; done: boolean }[]) {
  return sql`${JSON.stringify(items)}::jsonb`;
}

/**
 * Zlecenia (Etap 2, krok 5). Izolacja firm przez RLS (migrations/0015). `siteId`/`employeeId`/
 * `serviceId` są opcjonalne i celowo bez złożonego FK (patrz komentarz w `schema.ts`) – tu
 * sprawdzamy ręcznie ich istnienie i przynależność do firmy (a `siteId` dodatkowo do klienta).
 */
@Injectable()
export class JobsService {
  constructor(private readonly db: DatabaseService) {}

  async create(tenantId: string, input: JobInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      await this.validateReferences(tx, input);
      const r = await tx.execute<{
        id: string;
        client_id: string;
        client_name: string;
        site_id: string | null;
        employee_id: string | null;
        service_id: string | null;
        status: string;
        scheduled_at: Date | null;
        duration_minutes: number | null;
        price_cents: number;
        checklist: { label: string; done: boolean }[];
        notes: string | null;
        created_at: Date;
        updated_at: Date;
        conflict_ids: string[];
      }>(sql`
        with inserted as (
          insert into jobs (
            tenant_id, client_id, site_id, employee_id, service_id,
            status, scheduled_at, duration_minutes, price_cents, checklist, notes
          )
          values (
            ${tenantId}, ${input.clientId}, ${input.siteId ?? null}, ${input.employeeId ?? null},
            ${input.serviceId ?? null}, ${input.status}, ${input.scheduledAt ?? null},
            ${input.durationMinutes ?? null}, ${input.priceCents},
            ${checklistLiteral(input.checklist)}, ${input.notes ?? null}
          )
          returning *
        )
        select ${JOB_COLUMNS} from inserted as jobs join clients on clients.id = jobs.client_id
      `);
      const row = r.rows[0];
      if (!row) throw new Error("insert into jobs nie zwrócił wiersza");
      return toJob(row);
    });
  }

  async list(tenantId: string, from?: string, to?: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        client_id: string;
        client_name: string;
        site_id: string | null;
        employee_id: string | null;
        service_id: string | null;
        status: string;
        scheduled_at: Date | null;
        duration_minutes: number | null;
        price_cents: number;
        checklist: { label: string; done: boolean }[];
        notes: string | null;
        created_at: Date;
        updated_at: Date;
        conflict_ids: string[];
      }>(sql`
        select ${JOB_COLUMNS} ${JOB_FROM}
        where true
        ${
          from
            ? sql`and (jobs.scheduled_at is null or (jobs.scheduled_at at time zone 'Europe/Warsaw')::date >= ${from}::date)`
            : sql``
        }
        ${
          to
            ? sql`and (jobs.scheduled_at is null or (jobs.scheduled_at at time zone 'Europe/Warsaw')::date <= ${to}::date)`
            : sql``
        }
        order by jobs.created_at desc
      `);
      return r.rows.map(toJob);
    });
  }

  async get(tenantId: string, id: string) {
    return withTenant(this.db.db, tenantId, (tx) => this.findOrThrow(tx, id).then(toJob));
  }

  async update(tenantId: string, id: string, input: JobInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      await this.findOrThrow(tx, id);
      await this.validateReferences(tx, input);
      const r = await tx.execute<{
        id: string;
        client_id: string;
        client_name: string;
        site_id: string | null;
        employee_id: string | null;
        service_id: string | null;
        status: string;
        scheduled_at: Date | null;
        duration_minutes: number | null;
        price_cents: number;
        checklist: { label: string; done: boolean }[];
        notes: string | null;
        created_at: Date;
        updated_at: Date;
        conflict_ids: string[];
      }>(sql`
        with updated as (
          update jobs set
            client_id = ${input.clientId}, site_id = ${input.siteId ?? null},
            employee_id = ${input.employeeId ?? null}, service_id = ${input.serviceId ?? null},
            status = ${input.status}, scheduled_at = ${input.scheduledAt ?? null},
            duration_minutes = ${input.durationMinutes ?? null},
            price_cents = ${input.priceCents}, checklist = ${checklistLiteral(input.checklist)},
            notes = ${input.notes ?? null}
          where id = ${id}
          returning *
        )
        select ${JOB_COLUMNS} from updated as jobs join clients on clients.id = jobs.client_id
      `);
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "jobs.not_found");
      return toJob(row);
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute(sql`delete from jobs where id = ${id}`);
      if (r.rowCount === 0) throw new ApiError(HttpStatus.NOT_FOUND, "jobs.not_found");
    });
  }

  /**
   * Sprawdza istnienie i przynależność do BIEŻĄCEJ firmy (RLS filtruje resztę) klienta
   * i opcjonalnych odwołań; `siteId` musi dodatkowo należeć do WSKAZANEGO klienta.
   */
  private async validateReferences(tx: Tx, input: JobInput): Promise<void> {
    const client = await tx.execute(sql`select 1 from clients where id = ${input.clientId}`);
    if (client.rows.length === 0) {
      throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", {
        clientId: "client_id_not_found",
      });
    }
    if (input.siteId) {
      const site = await tx.execute(
        sql`select 1 from client_sites where id = ${input.siteId} and client_id = ${input.clientId}`,
      );
      if (site.rows.length === 0) {
        throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", {
          siteId: "site_id_not_found",
        });
      }
    }
    if (input.employeeId) {
      const employee = await tx.execute(
        sql`select 1 from employees where id = ${input.employeeId}`,
      );
      if (employee.rows.length === 0) {
        throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", {
          employeeId: "employee_id_not_found",
        });
      }
    }
    if (input.serviceId) {
      const service = await tx.execute(sql`select 1 from services where id = ${input.serviceId}`);
      if (service.rows.length === 0) {
        throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", {
          serviceId: "service_id_not_found",
        });
      }
    }
  }

  /** Wewnętrzna: wiersz zlecenia w BIEŻĄCYM kontekście firmy albo 404 (RLS filtruje cudze). */
  private async findOrThrow(tx: Tx, id: string): Promise<JobRow> {
    const r = await tx.execute<{
      id: string;
      client_id: string;
      client_name: string;
      site_id: string | null;
      employee_id: string | null;
      service_id: string | null;
      status: string;
      scheduled_at: Date | null;
      duration_minutes: number | null;
      price_cents: number;
      checklist: { label: string; done: boolean }[];
      notes: string | null;
      created_at: Date;
      updated_at: Date;
      conflict_ids: string[];
    }>(sql`select ${JOB_COLUMNS} ${JOB_FROM} where jobs.id = ${id}`);
    const row = r.rows[0];
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "jobs.not_found");
    return row;
  }
}
