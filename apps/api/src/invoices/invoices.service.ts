import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import {
  calculateInvoice,
  INVOICE_VAT_RATES,
  type InvoiceDraftCreateInput,
  type InvoiceDraftUpdateInput,
  type InvoiceLineInput,
  type InvoiceStatus,
  type InvoiceTotals,
  type InvoiceVatRate,
} from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import { ApiError } from "../auth/errors.js";
import { DatabaseService } from "../infra/database.service.js";

type Tx = Parameters<Parameters<typeof withTenant>[2]>[0];

/**
 * Formy wierszy w bazie (snake_case). Daty czytamy jako tekst `RRRR-MM-DD` (`to_char`), bo sterownik
 * zamieniłby kolumnę `date` na obiekt `Date` w strefie serwera, co przesuwa dzień.
 */
interface InvoiceRow {
  id: string;
  kind: string;
  status: InvoiceStatus;
  series_id: string | null;
  number: string | null;
  client_id: string;
  buyer_name: string;
  buyer_nip: string | null;
  buyer_address_l1: string | null;
  buyer_address_l2: string | null;
  issue_date: string | null;
  sale_date: string | null;
  period_from: string | null;
  period_to: string | null;
  payment_due_date: string | null;
  payment_form: number | null;
  bank_account: string | null;
  exemption_basis: string | null;
  notes: string | null;
  seller_name: string | null;
  seller_nip: string | null;
  seller_address_l1: string | null;
  seller_address_l2: string | null;
  seller_vat_status: string | null;
  total_net_cents: number;
  total_vat_cents: number;
  total_gross_cents: number;
  issued_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface LineRow {
  position: number;
  name: string;
  unit: string | null;
  quantity_milli: number;
  unit_price_cents: number;
  vat_rate: InvoiceVatRate;
  net_cents: number;
}

interface SummaryRow {
  rate: InvoiceVatRate;
  net_cents: number;
  vat_cents: number;
}

interface ListRow {
  id: string;
  status: InvoiceStatus;
  number: string | null;
  client_id: string;
  buyer_name: string;
  issue_date: string | null;
  total_net_cents: number;
  total_vat_cents: number;
  total_gross_cents: number;
  created_at: Date;
}

/**
 * `tx.execute<T>()` wymaga niejawnej sygnatury indeksu, której interfejsy nie mają, a typ mapowany
 * (w odróżnieniu od interfejsu) ją ma. Lint wymusza `interface` dla zwykłych kształtów, stąd ten zabieg.
 */
type Row<T> = { [K in keyof T]: T[K] };

const INVOICE_COLUMNS = sql`id, kind, status, series_id, number, client_id, buyer_name, buyer_nip,
  buyer_address_l1, buyer_address_l2,
  to_char(issue_date, 'YYYY-MM-DD') as issue_date, to_char(sale_date, 'YYYY-MM-DD') as sale_date,
  to_char(period_from, 'YYYY-MM-DD') as period_from, to_char(period_to, 'YYYY-MM-DD') as period_to,
  to_char(payment_due_date, 'YYYY-MM-DD') as payment_due_date,
  payment_form, bank_account, exemption_basis, notes,
  seller_name, seller_nip, seller_address_l1, seller_address_l2, seller_vat_status,
  total_net_cents, total_vat_cents, total_gross_cents, issued_at, created_at, updated_at`;

/** Pozycje wejściowe → kwoty. Przekroczenie limitów wartości to błąd danych (400), nie awaria. */
function totalsOf(lines: readonly InvoiceLineInput[]): InvoiceTotals {
  try {
    return calculateInvoice(lines);
  } catch (e) {
    if (e instanceof RangeError) {
      throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", {
        lines: "invoice_total_too_large",
      });
    }
    throw e;
  }
}

function toView(inv: InvoiceRow, lines: LineRow[], vatSummary: SummaryRow[]) {
  return {
    id: inv.id,
    kind: inv.kind,
    status: inv.status,
    seriesId: inv.series_id,
    number: inv.number,
    clientId: inv.client_id,
    buyerName: inv.buyer_name,
    buyerNip: inv.buyer_nip,
    buyerAddressLine1: inv.buyer_address_l1,
    buyerAddressLine2: inv.buyer_address_l2,
    sellerName: inv.seller_name,
    sellerNip: inv.seller_nip,
    sellerAddressLine1: inv.seller_address_l1,
    sellerAddressLine2: inv.seller_address_l2,
    sellerVatStatus: inv.seller_vat_status,
    issueDate: inv.issue_date,
    saleDate: inv.sale_date,
    periodFrom: inv.period_from,
    periodTo: inv.period_to,
    paymentDueDate: inv.payment_due_date,
    paymentForm: inv.payment_form,
    bankAccount: inv.bank_account,
    exemptionBasis: inv.exemption_basis,
    notes: inv.notes,
    lines: lines.map((l) => ({
      position: l.position,
      name: l.name,
      unit: l.unit,
      quantityMilli: l.quantity_milli,
      unitPriceCents: l.unit_price_cents,
      vatRate: l.vat_rate,
      netCents: l.net_cents,
    })),
    vatSummary: vatSummary.map((s) => ({
      rate: s.rate,
      netCents: s.net_cents,
      vatCents: s.vat_cents,
      grossCents: s.net_cents + s.vat_cents,
    })),
    totalNetCents: inv.total_net_cents,
    totalVatCents: inv.total_vat_cents,
    totalGrossCents: inv.total_gross_cents,
    issuedAt: inv.issued_at,
    createdAt: inv.created_at,
    updatedAt: inv.updated_at,
  };
}

export interface InvoiceListFilter {
  status?: InvoiceStatus | undefined;
  clientId?: string | undefined;
  limit: number;
}

/**
 * Faktury: szkice (Etap 3, krok 11c-2a). Wystawienie (numeracja, migawka sprzedawcy) dojdzie w 11c-2b.
 * Izolacja firm przez RLS (`withTenant`). Kwoty liczy serwer funkcją `calculateInvoice`; klient podaje tylko
 * ilość, cenę netto i stawkę. Edycja i usunięcie blokują wiersz faktury (`FOR UPDATE`), a wystawiona faktura
 * jest niezmienna (409 `invoices.immutable`; ostatnią linią obrony są triggery z migracji 0019).
 */
@Injectable()
export class InvoicesService {
  constructor(private readonly db: DatabaseService) {}

  async create(tenantId: string, input: InvoiceDraftCreateInput) {
    const calc = totalsOf(input.lines);
    return withTenant(this.db.db, tenantId, async (tx) => {
      const client = (
        await tx.execute<Row<{ id: string; name: string; nip: string | null }>>(
          sql`select id, name, nip from clients where id = ${input.clientId}`,
        )
      ).rows[0];
      if (!client) throw new ApiError(HttpStatus.NOT_FOUND, "invoices.client_not_found");
      const profile = (
        await tx.execute<Row<{ bank_account: string | null }>>(
          sql`select bank_account from tenants where id = ${tenantId}`,
        )
      ).rows[0];

      // Dane nabywcy to migawka: pominięte pola bierzemy z klienta, ale od tej chwili żyją własnym życiem.
      const buyerName = input.buyerName ?? client.name;
      const buyerNip = input.buyerNip === undefined ? client.nip : input.buyerNip;
      const bankAccount = input.bankAccount ?? profile?.bank_account ?? null;

      const created = (
        await tx.execute<Row<{ id: string }>>(sql`
          insert into invoices (
            tenant_id, client_id, buyer_name, buyer_nip, buyer_address_l1, buyer_address_l2,
            issue_date, sale_date, period_from, period_to, payment_due_date, payment_form,
            bank_account, exemption_basis, notes, total_net_cents, total_vat_cents, total_gross_cents)
          values (
            ${tenantId}, ${input.clientId}, ${buyerName}, ${buyerNip},
            ${input.buyerAddressLine1 ?? null}, ${input.buyerAddressLine2 ?? null},
            ${input.issueDate ?? null}, ${input.saleDate ?? null},
            ${input.periodFrom ?? null}, ${input.periodTo ?? null},
            ${input.paymentDueDate ?? null}, ${input.paymentForm ?? null},
            ${bankAccount}, ${input.exemptionBasis ?? null}, ${input.notes ?? null},
            ${calc.totalNetCents}, ${calc.totalVatCents}, ${calc.totalGrossCents})
          returning id`)
      ).rows[0];
      if (!created) throw new Error("Wstawienie faktury nie zwróciło identyfikatora");

      await this.insertLines(tx, tenantId, created.id, input.lines, calc);
      return this.load(tx, created.id);
    });
  }

  async get(tenantId: string, id: string) {
    return withTenant(this.db.db, tenantId, (tx) => this.load(tx, id));
  }

  async list(tenantId: string, filter: InvoiceListFilter) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const where = [sql`true`];
      if (filter.status) where.push(sql`status = ${filter.status}`);
      if (filter.clientId) where.push(sql`client_id = ${filter.clientId}`);
      const rows = (
        await tx.execute<Row<ListRow>>(sql`
          select id, status, number, client_id, buyer_name,
                 to_char(issue_date, 'YYYY-MM-DD') as issue_date,
                 total_net_cents, total_vat_cents, total_gross_cents, created_at
          from invoices
          where ${sql.join(where, sql` and `)}
          order by created_at desc, id desc
          limit ${filter.limit}`)
      ).rows;
      return rows.map((r) => ({
        id: r.id,
        status: r.status,
        number: r.number,
        clientId: r.client_id,
        buyerName: r.buyer_name,
        issueDate: r.issue_date,
        totalNetCents: r.total_net_cents,
        totalVatCents: r.total_vat_cents,
        totalGrossCents: r.total_gross_cents,
        createdAt: r.created_at,
      }));
    });
  }

  async update(tenantId: string, id: string, input: InvoiceDraftUpdateInput) {
    const calc = totalsOf(input.lines);
    return withTenant(this.db.db, tenantId, async (tx) => {
      await this.lockDraft(tx, id);
      await tx.execute(sql`
        update invoices set
          buyer_name = ${input.buyerName}, buyer_nip = ${input.buyerNip},
          buyer_address_l1 = ${input.buyerAddressLine1 ?? null},
          buyer_address_l2 = ${input.buyerAddressLine2 ?? null},
          issue_date = ${input.issueDate ?? null}, sale_date = ${input.saleDate ?? null},
          period_from = ${input.periodFrom ?? null}, period_to = ${input.periodTo ?? null},
          payment_due_date = ${input.paymentDueDate ?? null}, payment_form = ${input.paymentForm ?? null},
          bank_account = ${input.bankAccount ?? null}, exemption_basis = ${input.exemptionBasis ?? null},
          notes = ${input.notes ?? null},
          total_net_cents = ${calc.totalNetCents}, total_vat_cents = ${calc.totalVatCents},
          total_gross_cents = ${calc.totalGrossCents}, updated_at = now()
        where id = ${id}`);
      // Pozycje zastępujemy w całości (usuń i wstaw) w tej samej transakcji, pod blokadą faktury.
      await tx.execute(sql`delete from invoice_lines where invoice_id = ${id}`);
      await this.insertLines(tx, tenantId, id, input.lines, calc);
      return this.load(tx, id);
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await withTenant(this.db.db, tenantId, async (tx) => {
      await this.lockDraft(tx, id);
      await tx.execute(sql`delete from invoices where id = ${id}`);
    });
  }

  /** Blokuje wiersz faktury; 404, gdy jej nie ma (lub należy do innej firmy), 409, gdy nie jest szkicem. */
  private async lockDraft(tx: Tx, id: string): Promise<void> {
    const row = (
      await tx.execute<Row<{ status: InvoiceStatus }>>(
        sql`select status from invoices where id = ${id} for update`,
      )
    ).rows[0];
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, "invoices.not_found");
    if (row.status !== "draft") throw new ApiError(HttpStatus.CONFLICT, "invoices.immutable");
  }

  private async insertLines(
    tx: Tx,
    tenantId: string,
    invoiceId: string,
    lines: readonly InvoiceLineInput[],
    calc: InvoiceTotals,
  ): Promise<void> {
    if (lines.length === 0) return;
    const values = lines.map((l, i) => {
      const net = calc.lines[i];
      if (!net) throw new Error("Liczba pozycji w kalkulacji nie zgadza się z wejściem");
      return sql`(${tenantId}, ${invoiceId}, ${i + 1}, ${l.name}, ${l.unit ?? null}, ${l.quantityMilli},
        ${l.unitPriceCents}, ${l.vatRate}, ${net.netCents})`;
    });
    await tx.execute(sql`
      insert into invoice_lines
        (tenant_id, invoice_id, position, name, unit, quantity_milli, unit_price_cents, vat_rate, net_cents)
      values ${sql.join(values, sql`, `)}`);
  }

  /** Faktura z pozycjami i podsumowaniem VAT albo 404. Szkic liczy podsumowanie na bieżąco, wystawiona je czyta. */
  private async load(tx: Tx, id: string) {
    const inv = (
      await tx.execute<Row<InvoiceRow>>(
        sql`select ${INVOICE_COLUMNS} from invoices where id = ${id}`,
      )
    ).rows[0];
    if (!inv) throw new ApiError(HttpStatus.NOT_FOUND, "invoices.not_found");
    const lines = (
      await tx.execute<Row<LineRow>>(sql`
        select position, name, unit, quantity_milli, unit_price_cents, vat_rate, net_cents
        from invoice_lines where invoice_id = ${id} order by position`)
    ).rows;

    let summary: SummaryRow[];
    if (inv.status === "issued") {
      const stored = (
        await tx.execute<Row<SummaryRow>>(
          sql`select rate, net_cents, vat_cents from invoice_vat_summary where invoice_id = ${id}`,
        )
      ).rows;
      summary = INVOICE_VAT_RATES.flatMap((rate) => stored.filter((s) => s.rate === rate));
    } else {
      summary = calculateInvoice(
        lines.map((l) => ({
          quantityMilli: l.quantity_milli,
          unitPriceCents: l.unit_price_cents,
          vatRate: l.vat_rate,
        })),
      ).byRate.map((b) => ({ rate: b.rate, net_cents: b.netCents, vat_cents: b.vatCents }));
    }
    return toView(inv, lines, summary);
  }
}
