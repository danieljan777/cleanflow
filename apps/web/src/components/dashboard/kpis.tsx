import { getTranslations } from "next-intl/server";
import type { Dashboard } from "./dashboard-data";

/** Miniatury karty wskaźników (KPI). Tylko server-side – używa `getTranslations`. */
export async function DashboardKpis({ data }: { data: Dashboard }) {
  const t = await getTranslations("dashboard");
  const {
    jobsToday,
    revenueTodayCents,
    revenueMonthCents,
    avgJobCents,
    newClientsMonth,
    totalClients,
  } = data;

  const formatZloty = (cents: number): string =>
    cents === 0
      ? "–"
      : new Intl.NumberFormat("pl-PL", {
          style: "currency",
          currency: "PLN",
        }).format(cents / 100);

  return (
    <section className="rounded-card bg-surface p-4 shadow-card">
      <h2 className="text-sm font-bold text-ink-muted">{t("kpi")}</h2>
      <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <KpiRow
          label={t("kpiToday")}
          value={jobsToday.total}
          sub={t("kpiTodaySub", {
            planned: jobsToday.planned,
            inProgress: jobsToday.inProgress,
            done: jobsToday.done,
          })}
        />
        <KpiRow
          label={t("kpiRevenueToday")}
          value={formatZloty(revenueTodayCents)}
          sub={t("kpiRevenueTodaySub")}
        />
        <KpiRow
          label={t("kpiRevenueMonth")}
          value={formatZloty(revenueMonthCents)}
          sub={t("kpiRevenueMonthSub")}
        />
        <KpiRow
          label={t("kpiAvgJob")}
          value={avgJobCents === null ? t("kpiAvgJobNone") : formatZloty(avgJobCents)}
          sub={t("kpiAvgJobSub")}
        />
        <KpiRow
          label={t("kpiNewClients")}
          value={`${String(newClientsMonth)} z ${String(totalClients)}`}
          sub={t("kpiNewClientsSub")}
        />
        <KpiRow label={t("kpiTotalClients")} value={totalClients} sub={t("kpiTotalClientsSub")} />
      </div>
    </section>
  );
}

function KpiRow({ label, value, sub }: { label: string; value: string | number; sub: string }) {
  return (
    <div className="rounded-card bg-surface px-4 py-3 shadow-card">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="mt-1 text-base font-bold text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>
    </div>
  );
}
