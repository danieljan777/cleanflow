import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import type { ClientInput, ClientSiteInput } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import { ApiError } from "../auth/errors.js";
import { DatabaseService } from "../infra/database.service.js";
import { pgErrorOf } from "../infra/pg-error.js";

/**
 * Forma wiersza w bazie (snake_case). `tx.execute<T>()` wymaga, żeby `T` miał (niejawną)
 * sygnaturę indeksu – interfejsy jej nie mają, literały obiektowe mają. Stąd generyk w każdym
 * wywołaniu `execute` jest wypisany jako literał (patrz niżej), nie jako ten interfejs –
 * są strukturalnie zgodne, więc przypisanie do `ClientRow`/`SiteRow` nie wymaga rzutowania.
 */
interface ClientRow {
  id: string;
  kind: string;
  name: string;
  nip: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

interface SiteRow {
  id: string;
  client_id: string;
  label: string;
  address: string;
  access_notes: string | null;
  latitude: number | null;
  longitude: number | null;
  geocode_accuracy: number | null;
  geocode_source: string | null;
  geocoded_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const CLIENT_COLUMNS = sql`id, kind, name, nip, email, phone, notes, created_at, updated_at`;
export const SITE_COLUMNS = sql`id, client_id, label, address, access_notes, latitude, longitude, geocode_accuracy, geocode_source, geocoded_at, created_at, updated_at`;

function toClient(r: ClientRow) {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    nip: r.nip,
    email: r.email,
    phone: r.phone,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function toSite(r: SiteRow) {
  return {
    id: r.id,
    clientId: r.client_id,
    label: r.label,
    address: r.address,
    accessNotes: r.access_notes,
    latitude: r.latitude,
    longitude: r.longitude,
    geocodeAccuracy: r.geocode_accuracy,
    geocodeSource: r.geocode_source,
    geocodedAt: r.geocoded_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * Klienci i obiekty (krok 1, Etap 2 – CRM). Izolacja firm przez RLS (migrations/0009);
 * dostęp wyłącznie w kontekście `withTenant`, jak w całej resztzie API.
 */
@Injectable()
export class ClientsService {
  constructor(private readonly db: DatabaseService) {}

  async create(tenantId: string, input: ClientInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        kind: string;
        name: string;
        nip: string | null;
        email: string | null;
        phone: string | null;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        insert into clients (tenant_id, kind, name, nip, email, phone, notes)
        values (
          ${tenantId}, ${input.kind}, ${input.name}, ${input.nip ?? null},
          ${input.email ?? null}, ${input.phone ?? null}, ${input.notes ?? null}
        )
        returning ${CLIENT_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new Error("insert into clients nie zwrócił wiersza");
      return toClient(row);
    });
  }

  async list(tenantId: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        kind: string;
        name: string;
        nip: string | null;
        email: string | null;
        phone: string | null;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`select ${CLIENT_COLUMNS} from clients order by name`);
      return r.rows.map(toClient);
    });
  }

  /** Klient wraz z jego obiektami (lokalizacjami). */
  async get(tenantId: string, id: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const row = await this.findOrThrow(tx, id);
      const sites = await tx.execute<{
        id: string;
        client_id: string;
        label: string;
        address: string;
        access_notes: string | null;
        latitude: number | null;
        longitude: number | null;
        geocode_accuracy: number | null;
        geocode_source: string | null;
        geocoded_at: Date | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`select ${SITE_COLUMNS} from client_sites where client_id = ${id} order by label`);
      return { ...toClient(row), sites: sites.rows.map(toSite) };
    });
  }

  async update(tenantId: string, id: string, input: ClientInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        kind: string;
        name: string;
        nip: string | null;
        email: string | null;
        phone: string | null;
        notes: string | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        update clients set
          kind = ${input.kind}, name = ${input.name}, nip = ${input.nip ?? null},
          email = ${input.email ?? null}, phone = ${input.phone ?? null}, notes = ${input.notes ?? null}
        where id = ${id}
        returning ${CLIENT_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "clients.not_found");
      return toClient(row);
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    try {
      await withTenant(this.db.db, tenantId, async (tx) => {
        const r = await tx.execute(sql`delete from clients where id = ${id}`);
        if (r.rowCount === 0) throw new ApiError(HttpStatus.NOT_FOUND, "clients.not_found");
      });
    } catch (e) {
      // Faktura to dokument księgowy: klucz obcy (bez kaskady) nie pozwala usunąć klienta, który ją ma.
      const dbError = pgErrorOf(e);
      if (dbError?.code === "23503" && dbError.constraint?.startsWith("invoices_")) {
        throw new ApiError(HttpStatus.CONFLICT, "clients.has_invoices");
      }
      throw e;
    }
  }

  async addSite(tenantId: string, clientId: string, input: ClientSiteInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      // 404 czytelne dla nieistniejącego/cudzego klienta – złożony FK (0008) i tak by to
      // zablokował (23503), ale wcześniejsze sprawdzenie daje lepszy komunikat dla frontendu.
      await this.findOrThrow(tx, clientId);
      const r = await tx.execute<{
        id: string;
        client_id: string;
        label: string;
        address: string;
        access_notes: string | null;
        latitude: number | null;
        longitude: number | null;
        geocode_accuracy: number | null;
        geocode_source: string | null;
        geocoded_at: Date | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        insert into client_sites (tenant_id, client_id, label, address, access_notes)
        values (${tenantId}, ${clientId}, ${input.label}, ${input.address}, ${input.accessNotes ?? null})
        returning ${SITE_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new Error("insert into client_sites nie zwrócił wiersza");
      return toSite(row);
    });
  }

  async updateSite(tenantId: string, clientId: string, siteId: string, input: ClientSiteInput) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        client_id: string;
        label: string;
        address: string;
        access_notes: string | null;
        latitude: number | null;
        longitude: number | null;
        geocode_accuracy: number | null;
        geocode_source: string | null;
        geocoded_at: Date | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        update client_sites set
          label = ${input.label}, address = ${input.address}, access_notes = ${input.accessNotes ?? null},
          -- Zmiana adresu zeruje lokalizację w całości (w SET kolumny oznaczają STARY wiersz):
          -- współrzędne po starym adresie nie mogą zostać przy nowym miejscu.
          latitude = case when address is distinct from ${input.address} then null else latitude end,
          longitude = case when address is distinct from ${input.address} then null else longitude end,
          geocode_accuracy = case when address is distinct from ${input.address} then null else geocode_accuracy end,
          geocode_source = case when address is distinct from ${input.address} then null else geocode_source end,
          geocoded_at = case when address is distinct from ${input.address} then null else geocoded_at end
        where id = ${siteId} and client_id = ${clientId}
        returning ${SITE_COLUMNS}
      `);
      const row = r.rows[0];
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "clients.site_not_found");
      return toSite(row);
    });
  }

  async removeSite(tenantId: string, clientId: string, siteId: string): Promise<void> {
    await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute(
        sql`delete from client_sites where id = ${siteId} and client_id = ${clientId}`,
      );
      if (r.rowCount === 0) throw new ApiError(HttpStatus.NOT_FOUND, "clients.site_not_found");
    });
  }

  /** Wewnętrzna: wiersz klienta w BIEŻĄCYM kontekście firmy albo 404 (RLS filtruje cudzych). */
  private async findOrThrow(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    id: string,
  ): Promise<ClientRow> {
    const r = await tx.execute<{
      id: string;
      kind: string;
      name: string;
      nip: string | null;
      email: string | null;
      phone: string | null;
      notes: string | null;
      created_at: Date;
      updated_at: Date;
    }>(sql`select ${CLIENT_COLUMNS} from clients where id = ${id}`);
    const row = r.rows[0];
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "clients.not_found");
    return row;
  }
}
