import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import type { EmployeeDocumentInput, EmployeeInput } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import { ApiError } from "../auth/errors.js";
import { DatabaseService } from "../infra/database.service.js";

/**
 * Forma wiersza w bazie (snake_case). `tx.execute<T>()` wymaga, żeby `T` miał (niejawną)
 * sygnaturę indeksu – interfejsy jej nie mają, literały obiektowe mają (patrz `clients.service.ts`).
 * Dlatego poniższe interfejsy służą tylko typowaniu `toEmployee`/`toDocument`, a wywołania
 * `tx.execute` dostają osobno wypisany literał o tym samym kształcie.
 */
interface EmployeeRow {
  id: string;
  full_name: string;
  employment_type: string;
  rate_type: string;
  rate_cents: number;
  qualifications: string[];
  languages: string[];
  phone: string | null;
  email: string | null;
  active: boolean;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

interface DocumentRow {
  id: string;
  employee_id: string;
  label: string;
  expires_at: string;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

const EMPLOYEE_COLUMNS = sql`id, full_name, employment_type, rate_type, rate_cents, qualifications, languages, phone, email, active, notes, created_at, updated_at`;
const DOCUMENT_COLUMNS = sql`id, employee_id, label, expires_at, notes, created_at, updated_at`;

/**
 * `sql` traktuje interpolowaną TABLICĘ jako listę wartości (np. do `IN (...)`), nie jako
 * pojedynczy parametr tablicowy – literał `ARRAY[...]` budujemy ręcznie (wzorzec services.service.ts).
 */
function textArrayLiteral(items: readonly string[]) {
  if (items.length === 0) return sql`'{}'::text[]`;
  return sql`ARRAY[${sql.join(
    items.map((item) => sql`${item}`),
    sql`, `,
  )}]::text[]`;
}

function toEmployee(r: EmployeeRow) {
  return {
    id: r.id,
    fullName: r.full_name,
    employmentType: r.employment_type,
    rateType: r.rate_type,
    rateCents: r.rate_cents,
    qualifications: r.qualifications,
    languages: r.languages,
    phone: r.phone,
    email: r.email,
    active: r.active,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toDocument(r: DocumentRow) {
  return {
    id: r.id,
    employeeId: r.employee_id,
    label: r.label,
    expiresAt: r.expires_at,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * Kartoteki pracowników i dokumenty z terminem ważności (Etap 2, krok 4).
 * Izolacja firm przez RLS (migrations/0013); dostęp wyłącznie w kontekście `withTenant`.
 */
@Injectable()
export class EmployeesService {
  constructor(private readonly db: DatabaseService) {}

  async create(tenantId: string, input: EmployeeInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        full_name: string;
        employment_type: string;
        rate_type: string;
        rate_cents: number;
        qualifications: string[];
        languages: string[];
        phone: string | null;
        email: string | null;
        active: boolean;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        insert into employees (
          tenant_id, full_name, employment_type, rate_type, rate_cents,
          qualifications, languages, phone, email, active, notes
        )
        values (
          ${tenantId}, ${input.fullName}, ${input.employmentType}, ${input.rateType}, ${input.rateCents},
          ${textArrayLiteral(input.qualifications)}, ${textArrayLiteral(input.languages)},
          ${input.phone ?? null}, ${input.email ?? null}, ${input.active}, ${input.notes ?? null}
        )
        returning ${EMPLOYEE_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new Error("insert into employees nie zwrócił wiersza");
      return toEmployee(row);
    });
  }

  async list(tenantId: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        full_name: string;
        employment_type: string;
        rate_type: string;
        rate_cents: number;
        qualifications: string[];
        languages: string[];
        phone: string | null;
        email: string | null;
        active: boolean;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`select ${EMPLOYEE_COLUMNS} from employees order by full_name`);
      return r.rows.map(toEmployee);
    });
  }

  /** Pracownik wraz z jego dokumentami (terminy ważności), posortowanymi wg najbliższego terminu. */
  async get(tenantId: string, id: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const row = await this.findOrThrow(tx, id);
      const docs = await tx.execute<{
        id: string;
        employee_id: string;
        label: string;
        expires_at: string;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        sql`select ${DOCUMENT_COLUMNS} from employee_documents where employee_id = ${id} order by expires_at`,
      );
      return { ...toEmployee(row), documents: docs.rows.map(toDocument) };
    });
  }

  async update(tenantId: string, id: string, input: EmployeeInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        full_name: string;
        employment_type: string;
        rate_type: string;
        rate_cents: number;
        qualifications: string[];
        languages: string[];
        phone: string | null;
        email: string | null;
        active: boolean;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        update employees set
          full_name = ${input.fullName}, employment_type = ${input.employmentType},
          rate_type = ${input.rateType}, rate_cents = ${input.rateCents},
          qualifications = ${textArrayLiteral(input.qualifications)},
          languages = ${textArrayLiteral(input.languages)},
          phone = ${input.phone ?? null}, email = ${input.email ?? null},
          active = ${input.active}, notes = ${input.notes ?? null}
        where id = ${id}
        returning ${EMPLOYEE_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "employees.not_found");
      return toEmployee(row);
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute(sql`delete from employees where id = ${id}`);
      if (r.rowCount === 0) throw new ApiError(HttpStatus.NOT_FOUND, "employees.not_found");
    });
  }

  async addDocument(tenantId: string, employeeId: string, input: EmployeeDocumentInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      // 404 czytelne dla nieistniejącego/cudzego pracownika – złożony FK i tak by zablokował
      // (23503), ale wcześniejsze sprawdzenie daje lepszy komunikat dla frontendu.
      await this.findOrThrow(tx, employeeId);
      const r = await tx.execute<{
        id: string;
        employee_id: string;
        label: string;
        expires_at: string;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        insert into employee_documents (tenant_id, employee_id, label, expires_at, notes)
        values (${tenantId}, ${employeeId}, ${input.label}, ${input.expiresAt}, ${input.notes ?? null})
        returning ${DOCUMENT_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new Error("insert into employee_documents nie zwrócił wiersza");
      return toDocument(row);
    });
  }

  async updateDocument(
    tenantId: string,
    employeeId: string,
    docId: string,
    input: EmployeeDocumentInput,
  ) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        employee_id: string;
        label: string;
        expires_at: string;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        update employee_documents set
          label = ${input.label}, expires_at = ${input.expiresAt}, notes = ${input.notes ?? null}
        where id = ${docId} and employee_id = ${employeeId}
        returning ${DOCUMENT_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "employees.document_not_found");
      return toDocument(row);
    });
  }

  async removeDocument(tenantId: string, employeeId: string, docId: string): Promise<void> {
    await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute(
        sql`delete from employee_documents where id = ${docId} and employee_id = ${employeeId}`,
      );
      if (r.rowCount === 0)
        throw new ApiError(HttpStatus.NOT_FOUND, "employees.document_not_found");
    });
  }

  /** Wewnętrzna: wiersz pracownika w BIEŻĄCYM kontekście firmy albo 404 (RLS filtruje cudzych). */
  private async findOrThrow(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    id: string,
  ): Promise<EmployeeRow> {
    const r = await tx.execute<{
      id: string;
      full_name: string;
      employment_type: string;
      rate_type: string;
      rate_cents: number;
      qualifications: string[];
      languages: string[];
      phone: string | null;
      email: string | null;
      active: boolean;
      notes: string | null;
      created_at: Date;
      updated_at: Date;
    }>(sql`select ${EMPLOYEE_COLUMNS} from employees where id = ${id}`);
    const row = r.rows[0];
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "employees.not_found");
    return row;
  }
}
