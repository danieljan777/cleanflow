import { Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import { sql } from "drizzle-orm";
import { DatabaseService } from "../infra/database.service.js";

/** Ile dni naprzód pokazujemy dokumenty pracowników zbliżające się do końca ważności. */
export const DOCUMENT_WARNING_DAYS = 30;
/** Maksymalna liczba pozycji na listach alertów (reszta jest tylko w liczniku). */
const ALERT_LIST_LIMIT = 10;

/**
 * Pulpit (Etap 2, krok 7): wskaźniki dnia i miesiąca oraz alerty wymagające reakcji.
 *
 * Dzień i miesiąc liczone są w strefie Europe/Warsaw PO STRONIE BAZY – `scheduled_at` jest w
 * UTC, więc zlecenie o 00:30 czasu polskiego należy do INNEGO dnia niż jego data UTC.
 * Przychód = suma cen zleceń w statusie „zakończone” lub „rozliczone” (nie liczymy zleceń
 * jeszcze nie wykonanych); zlecenia bez terminu nie wchodzą w żadne statystyki dnia/miesiąca.
 * Marży i obłożenia ekip jeszcze nie liczymy – wymagają kosztów i czasu trwania zlecenia.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly db: DatabaseService) {}

  async get(tenantId: string) {
    return withTenant(this.db.db, tenantId, async (tx) => {
      const stats = await tx.execute<{
        today: string;
        today_planned: number;
        today_in_progress: number;
        today_done: number;
        revenue_today: string;
        revenue_month: string;
        done_month: number;
        jobs_month: number;
      }>(sql`
        with ctx as (select (now() at time zone 'Europe/Warsaw')::date as today),
        j as (
          select status, price_cents,
                 (scheduled_at at time zone 'Europe/Warsaw')::date as d
          from jobs where scheduled_at is not null
        )
        select
          to_char(ctx.today, 'YYYY-MM-DD') as today,
          (count(*) filter (where j.d = ctx.today and j.status in ('nowe','zaplanowane')))::int
            as today_planned,
          (count(*) filter (where j.d = ctx.today
            and j.status in ('w_drodze','w_realizacji','do_akceptacji')))::int as today_in_progress,
          (count(*) filter (where j.d = ctx.today and j.status in ('zakonczone','rozliczone')))::int
            as today_done,
          coalesce(sum(j.price_cents) filter (where j.d = ctx.today
            and j.status in ('zakonczone','rozliczone')), 0)::text as revenue_today,
          coalesce(sum(j.price_cents) filter (
            where date_trunc('month', j.d) = date_trunc('month', ctx.today)
            and j.status in ('zakonczone','rozliczone')), 0)::text as revenue_month,
          (count(*) filter (
            where date_trunc('month', j.d) = date_trunc('month', ctx.today)
            and j.status in ('zakonczone','rozliczone')))::int as done_month,
          (count(*) filter (
            where date_trunc('month', j.d) = date_trunc('month', ctx.today)))::int as jobs_month
        from ctx left join j on true
        group by ctx.today
      `);
      const s = stats.rows[0];
      if (!s) throw new Error("zapytanie o statystyki pulpitu nie zwróciło wiersza");

      const clients = await tx.execute<{ new_clients_month: number; total_clients: number }>(sql`
        select
          (count(*) filter (where date_trunc('month', created_at at time zone 'Europe/Warsaw')
            = date_trunc('month', now() at time zone 'Europe/Warsaw')))::int as new_clients_month,
          (count(*))::int as total_clients
        from clients
      `);
      const c = clients.rows[0];

      // Nieobsadzone: jeszcze nie wykonane, z terminem od dziś w górę ALBO bez terminu.
      const unassigned = await tx.execute<{
        id: string;
        client_name: string;
        scheduled_at: string | null;
        total: number;
      }>(sql`
        select jobs.id, clients.name as client_name, jobs.scheduled_at,
               (count(*) over ())::int as total
        from jobs join clients on clients.id = jobs.client_id
        where jobs.employee_id is null
          and jobs.status not in ('zakonczone','rozliczone')
          and (jobs.scheduled_at is null
               or (jobs.scheduled_at at time zone 'Europe/Warsaw')::date
                  >= (now() at time zone 'Europe/Warsaw')::date)
        order by jobs.scheduled_at nulls last, jobs.created_at
        limit ${ALERT_LIST_LIMIT}
      `);

      // Tylko AKTYWNI pracownicy; przeterminowane (days_left < 0) też – to najpilniejsze.
      const docs = await tx.execute<{
        id: string;
        employee_id: string;
        employee_name: string;
        label: string;
        expires_at: string;
        days_left: number;
        total: number;
      }>(sql`
        select d.id, d.employee_id, e.full_name as employee_name, d.label,
               to_char(d.expires_at, 'YYYY-MM-DD') as expires_at,
               (d.expires_at - (now() at time zone 'Europe/Warsaw')::date)::int as days_left,
               (count(*) over ())::int as total
        from employee_documents d join employees e on e.id = d.employee_id
        where e.active
          and d.expires_at <= (now() at time zone 'Europe/Warsaw')::date + ${DOCUMENT_WARNING_DAYS}::int
        order by d.expires_at
        limit ${ALERT_LIST_LIMIT}
      `);

      const done = s.done_month;
      const revenueMonth = Number(s.revenue_month);
      return {
        today: s.today,
        jobsToday: {
          planned: s.today_planned,
          inProgress: s.today_in_progress,
          done: s.today_done,
          total: s.today_planned + s.today_in_progress + s.today_done,
        },
        revenueTodayCents: Number(s.revenue_today),
        revenueMonthCents: revenueMonth,
        jobsMonth: s.jobs_month,
        // Średnia z zakończonych w tym miesiącu; null gdy nie ma żadnego (zamiast dzielenia przez 0).
        avgJobCents: done > 0 ? Math.round(revenueMonth / done) : null,
        newClientsMonth: c?.new_clients_month ?? 0,
        totalClients: c?.total_clients ?? 0,
        alerts: {
          unassignedJobsTotal: unassigned.rows[0]?.total ?? 0,
          unassignedJobs: unassigned.rows.map((r) => ({
            id: r.id,
            clientName: r.client_name,
            scheduledAt: r.scheduled_at,
          })),
          expiringDocumentsTotal: docs.rows[0]?.total ?? 0,
          expiringDocuments: docs.rows.map((r) => ({
            id: r.id,
            employeeId: r.employee_id,
            employeeName: r.employee_name,
            label: r.label,
            expiresAt: r.expires_at,
            daysLeft: r.days_left,
          })),
        },
      };
    });
  }
}
