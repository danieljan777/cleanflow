import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import type { TenantProfileInput } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import pg from "pg";
import { ApiError } from "../auth/errors.js";
import { DatabaseService } from "../infra/database.service.js";

/** Forma wiersza w bazie (snake_case). */
interface ProfileRow {
  name: string;
  nip: string | null;
  address_line1: string | null;
  address_line2: string | null;
  bank_account: string | null;
  vat_status: string;
  vat_exemption_basis: string | null;
}

/**
 * `tx.execute<T>()` wymaga niejawnej sygnatury indeksu, której interfejsy nie mają, a typ mapowany
 * (w odróżnieniu od interfejsu) ją ma. Lint wymusza `interface` dla zwykłych kształtów, stąd ten zabieg.
 */
type ProfileResult = { [K in keyof ProfileRow]: ProfileRow[K] };

const COLUMNS = sql`name, nip, address_line1, address_line2, bank_account, vat_status, vat_exemption_basis`;

function toProfile(r: ProfileRow) {
  return {
    name: r.name,
    nip: r.nip,
    addressLine1: r.address_line1,
    addressLine2: r.address_line2,
    bankAccount: r.bank_account,
    vatStatus: r.vat_status,
    vatExemptionBasis: r.vat_exemption_basis,
  };
}

/** Błąd PostgreSQL z wyjątku; drizzle opakowuje błąd sterownika, a właściwy jest w `cause`. */
function pgErrorOf(e: unknown): pg.DatabaseError | undefined {
  if (e instanceof pg.DatabaseError) return e;
  const cause = (e as { cause?: unknown } | null)?.cause;
  return cause instanceof pg.DatabaseError ? cause : undefined;
}

/**
 * Profil firmy: dane sprzedawcy do faktur (Etap 3, krok 11c-1). Wiersz firmy widzi tylko ona sama (RLS).
 *
 * NIP można USTAWIĆ tylko wtedy, gdy firma go nie ma (rejestracja go nie wymaga). Zmiana istniejącego
 * numeru jest zabroniona, bo NIP identyfikuje sprzedawcę w KSeF i w unikalności numerów faktur.
 * Pominięcie NIP-u w żądaniu zostawia go bez zmian; podanie tego samego numeru jest bezpieczne.
 */
@Injectable()
export class TenantProfileService {
  constructor(private readonly db: DatabaseService) {}

  async get(tenantId: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<ProfileResult>(
        sql`select ${COLUMNS} from tenants where id = ${tenantId}`,
      );
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "profile.not_found");
      return toProfile(row);
    });
  }

  async update(tenantId: string, input: TenantProfileInput) {
    try {
      return await withTenant(this.db.db, tenantId, async (tx) => {
        // Blokada wiersza: dwa równoległe zapisy NIP-u nie mogą się ominąć.
        const current = (
          await tx.execute<{ nip: string | null }>(
            sql`select nip from tenants where id = ${tenantId} for update`,
          )
        ).rows[0];
        if (!current) throw new ApiError(HttpStatus.NOT_FOUND, "profile.not_found");
        if (input.nip !== undefined && current.nip !== null && current.nip !== input.nip) {
          throw new ApiError(HttpStatus.CONFLICT, "profile.nip_locked");
        }
        const nip = current.nip ?? input.nip ?? null;

        const r = await tx.execute<ProfileResult>(sql`
          update tenants set
            name = ${input.name},
            nip = ${nip},
            address_line1 = ${input.addressLine1 ?? null},
            address_line2 = ${input.addressLine2 ?? null},
            bank_account = ${input.bankAccount ?? null},
            vat_status = ${input.vatStatus},
            vat_exemption_basis = ${input.vatExemptionBasis ?? null},
            updated_at = now()
          where id = ${tenantId}
          returning ${COLUMNS}`);
        const row = r.rows[0];
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "profile.not_found");
        return toProfile(row);
      });
    } catch (e) {
      const dbError = pgErrorOf(e);
      if (dbError?.code === "23505" && dbError.constraint === "tenants_nip_unique") {
        throw new ApiError(HttpStatus.CONFLICT, "tenant.nip_taken");
      }
      throw e;
    }
  }
}
