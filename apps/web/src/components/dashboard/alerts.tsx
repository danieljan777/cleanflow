import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { TIME_ZONE } from "@/i18n/config";
import type { Dashboard, DashboardExpiringDocument } from "./dashboard-data";

/** „12 lis, 09:00” – w czasie warszawskim, nie w strefie serwera. */
const shortDateTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** Jak pilny jest dokument: od tego zależy kolor paska i plakietki w wierszu. */
type Urgency = "overdue" | "soon" | "later";

const URGENCY_STRIPE: Record<Urgency, string> = {
  overdue: "border-warn",
  soon: "border-warn/40",
  later: "border-line",
};
const URGENCY_BADGE: Record<Urgency, string> = {
  overdue: "bg-warn text-accent-ink",
  soon: "border border-warn bg-warn-soft text-warn",
  later: "bg-bg text-ink-muted",
};

function documentUrgency(daysLeft: number): Urgency {
  // Do 14 dni przed końcem ważności zostaje czas na umówienie badania lub szkolenia.
  if (daysLeft < 0) return "overdue";
  if (daysLeft <= 14) return "soon";
  return "later";
}

/**
 * Alerty: dwie listy obok siebie w jednej powierzchni, rozdzielone cienką linią.
 * 1. Nieobsadzone zlecenia (pracownik nie przypisany + termin od dziś w górę lub bez terminu)
 * 2. Wygasające dokumenty pracowników (w oknie 30 dni, wliczając przeterminowane)
 */
export async function DashboardAlerts({ data }: { data: Dashboard }) {
  const t = await getTranslations("dashboard");
  const { alerts } = data;

  const docLabel = (doc: DashboardExpiringDocument): string => {
    if (doc.daysLeft < 0) return t("docOverdue", { count: Math.abs(doc.daysLeft) });
    if (doc.daysLeft === 0) return t("docToday");
    if (doc.daysLeft === 1) return t("docTomorrow");
    return t("docInDays", { count: doc.daysLeft });
  };

  const unassignedMore = alerts.unassignedJobsTotal - alerts.unassignedJobs.length;
  const expiringMore = alerts.expiringDocumentsTotal - alerts.expiringDocuments.length;

  return (
    <section className="rounded-card bg-surface shadow-card">
      <h2 className="border-b border-line px-4 py-3 text-lg font-bold md:px-5">{t("alerts")}</h2>
      <div className="grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
        <AlertColumn title={t("unassigned")} count={alerts.unassignedJobsTotal}>
          {alerts.unassignedJobs.length === 0 ? (
            <p className="text-sm text-ink-muted">{t("unassignedEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {alerts.unassignedJobs.map((job) => (
                <li key={job.id}>
                  <Link
                    href={`/zlecenia/${job.id}`}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-r-card border-l-4 border-warn py-2 pl-3 pr-2 hover:bg-bg"
                  >
                    <span className="font-bold">{job.clientName}</span>
                    <span className="text-sm text-ink-muted">
                      {job.scheduledAt
                        ? shortDateTime.format(new Date(job.scheduledAt))
                        : t("unassignedNoDate")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {unassignedMore > 0 ? (
            <p className="mt-2 pl-4 text-sm text-ink-muted">
              {t("alertsMore", { count: unassignedMore })}
            </p>
          ) : null}
        </AlertColumn>

        <AlertColumn title={t("expiringDocuments")} count={alerts.expiringDocumentsTotal}>
          {alerts.expiringDocuments.length === 0 ? (
            <p className="text-sm text-ink-muted">{t("expiringEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {alerts.expiringDocuments.map((doc) => {
                const urgency = documentUrgency(doc.daysLeft);
                return (
                  <li key={doc.id}>
                    <Link
                      href={`/pracownicy/${doc.employeeId}`}
                      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-r-card border-l-4 py-2 pl-3 pr-2 hover:bg-bg ${URGENCY_STRIPE[urgency]}`}
                    >
                      <span>
                        <span className="block font-bold">{doc.label}</span>
                        <span className="block text-sm text-ink-muted">{doc.employeeName}</span>
                      </span>
                      <span
                        className={`rounded-card px-2 py-0.5 text-sm ${URGENCY_BADGE[urgency]}`}
                      >
                        {docLabel(doc)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {expiringMore > 0 ? (
            <p className="mt-2 pl-4 text-sm text-ink-muted">
              {t("alertsMore", { count: expiringMore })}
            </p>
          ) : null}
        </AlertColumn>
      </div>
    </section>
  );
}

function AlertColumn({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <div className="p-4 md:p-5">
      <h3 className="mb-3 flex items-center gap-2 font-bold">
        <span
          className={`rounded-full px-2 py-0.5 text-sm tabular-nums ${count > 0 ? "bg-warn text-accent-ink" : "bg-accent-soft text-accent"}`}
        >
          {count}
        </span>
        {title}
      </h3>
      {children}
    </div>
  );
}
