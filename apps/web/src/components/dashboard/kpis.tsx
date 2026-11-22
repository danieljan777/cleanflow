import { getTranslations } from "next-intl/server";
import type { Dashboard } from "./dashboard-data";

// Na pulpicie pomijamy „,00” przy pełnych złotych: „41 250 zł” zamiast „41 250,00 zł” (krótsze).
const money = new Intl.NumberFormat("pl-PL", {
  style: "currency",
  currency: "PLN",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const formatZloty = (cents: number): string => (cents === 0 ? "–" : money.format(cents / 100));

/**
 * Wskaźniki dnia i miesiąca. Jedna powierzchnia, bez kart w kartach: na górze pasek postępu
 * dnia (zakończone → w toku → zaplanowane), niżej liczby bez ramek. Tylko server-side.
 */
export async function DashboardKpis({ data }: { data: Dashboard }) {
  const t = await getTranslations("dashboard");
  const { jobsToday, revenueTodayCents, revenueMonthCents, avgJobCents } = data;

  return (
    <section className="rounded-card bg-surface shadow-card">
      <h2 className="border-b border-line px-4 py-3 text-lg font-bold md:px-5">{t("kpi")}</h2>

      <div className="border-b border-line p-4 md:p-5">
        <div className="flex items-baseline justify-between gap-4">
          <p className="font-bold">{t("kpiToday")}</p>
          <p className="text-2xl font-bold tabular-nums">{jobsToday.total}</p>
        </div>
        <DayBar jobs={jobsToday} />
        {jobsToday.total === 0 ? (
          <p className="mt-3 text-sm text-ink-muted">{t("dayNone")}</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-muted">
            <Legend swatch="bg-accent" text={t("dayDone", { count: jobsToday.done })} />
            <Legend
              swatch="bg-accent/50"
              text={t("dayInProgress", { count: jobsToday.inProgress })}
            />
            <Legend
              swatch="bg-accent-soft ring-1 ring-inset ring-accent/40"
              text={t("dayPlanned", { count: jobsToday.planned })}
            />
          </ul>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-4 sm:grid-cols-3 md:p-5 xl:grid-cols-5">
        <Stat
          label={t("kpiRevenueToday")}
          value={formatZloty(revenueTodayCents)}
          sub={t("kpiRevenueTodaySub")}
        />
        <Stat
          label={t("kpiRevenueMonth")}
          value={formatZloty(revenueMonthCents)}
          sub={t("kpiRevenueMonthSub")}
        />
        <Stat
          label={t("kpiAvgJob")}
          value={avgJobCents === null ? t("kpiAvgJobNone") : formatZloty(avgJobCents)}
          sub={t("kpiAvgJobSub")}
        />
        <Stat
          label={t("kpiNewClients")}
          value={String(data.newClientsMonth)}
          sub={t("kpiNewClientsSub")}
        />
        <Stat
          label={t("kpiTotalClients")}
          value={String(data.totalClients)}
          sub={t("kpiTotalClientsSub")}
        />
      </dl>
    </section>
  );
}

/**
 * Pasek proporcji dnia jako SVG: szerokości idą atrybutami (`width="40"`), a nie `style=""`,
 * bo CSP na produkcji (`style-src` bez 'unsafe-inline') blokuje style wstawione w atrybucie.
 * Informację niesie legenda pod paskiem, więc sam pasek jest dla czytników ekranu ozdobą.
 */
function DayBar({ jobs }: { jobs: Dashboard["jobsToday"] }) {
  const total = Math.max(jobs.total, 1);
  const done = (jobs.done / total) * 100;
  const inProgress = (jobs.inProgress / total) * 100;
  return (
    <div className="mt-3 overflow-hidden rounded-full bg-accent-soft" aria-hidden="true">
      <svg viewBox="0 0 100 1" preserveAspectRatio="none" className="block h-3 w-full">
        <rect x={0} y={0} width={done} height={1} className="fill-accent" />
        <rect x={done} y={0} width={inProgress} height={1} className="fill-accent/50" />
      </svg>
    </div>
  );
}

function Legend({ swatch, text }: { swatch: string; text: string }) {
  return (
    <li className="flex items-center gap-2">
      <span className={`size-3 rounded-full ${swatch}`} aria-hidden="true" />
      {text}
    </li>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  // Liczba/kwota (zaczyna się od cyfry albo „–”) dostaje duży rozmiar; komunikat typu
  // „Brak danych” zostaje małym, przygaszonym tekstem, żeby nie łamał siatki.
  const isNumber = /^[\d–]/.test(value);
  return (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd
        className={`mt-1 tabular-nums ${isNumber ? "whitespace-nowrap text-2xl font-bold" : "text-base text-ink-muted"}`}
      >
        {value}
      </dd>
      <dd className="mt-0.5 text-xs text-ink-muted">{sub}</dd>
    </div>
  );
}
