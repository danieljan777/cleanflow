import { sql } from "drizzle-orm";
import type { TenantTx } from "./tenant.js";

/**
 * Nadaje kolejny numer w serii dla danego okresu (`period_key`: `RRRR-MM`, `RRRR` lub pusty – patrz
 * `invoicePeriodKey` w @cleanflow/shared). Wywołuj w tej samej transakcji (`withTenant`), w której
 * wystawiasz fakturę.
 *
 * Jedno atomowe `INSERT … ON CONFLICT DO UPDATE` blokuje wiersz licznika do końca transakcji, więc
 * równoległe wystawienia dostają kolejne, różne numery, a wycofanie transakcji cofa też numer (bez dziur).
 * Wiersz jest osobny dla każdego okresu, więc faktura z datą z poprzedniego miesiąca nie cofa licznika
 * bieżącego okresu. Seria musi należeć do firmy (złożony FK), inaczej błąd naruszenia klucza obcego.
 */
export async function nextInvoiceCounter(
  tx: TenantTx,
  tenantId: string,
  seriesId: string,
  periodKey: string,
): Promise<number> {
  const result = await tx.execute<{ last_number: number }>(sql`
    insert into invoice_number_counters (tenant_id, series_id, period_key, last_number)
    values (${tenantId}, ${seriesId}, ${periodKey}, 1)
    on conflict (series_id, period_key)
    do update set last_number = invoice_number_counters.last_number + 1
    returning last_number`);
  const row = result.rows[0];
  if (!row) throw new Error("Licznik numeracji nie zwrócił wartości");
  return row.last_number;
}
