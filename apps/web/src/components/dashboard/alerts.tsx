import Link from "next/link";
import { getTranslations } from "next-intl/server";

import type { Dashboard } from "./dashboard-data";

/**
 * Kartuszki alertów:
 * 1. Nieobsadzone zlecenia (pracownik nie przypisany + termin od dziś w górę lub bez terminu)
 * 2. Wygasające dokumenty pracowników (w oknie 30 dni, wliczając przeterminowane)
 */
export async function DashboardAlerts({ data }: { data: Dashboard }) {
  const t = await getTranslations("dashboard");
  const { alerts } = data;

  return (
    <section className="rounded-card bg-surface p-4 shadow-card">
      <h2 className="text-sm font-bold text-ink-muted">{t("alerts")}</h2>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <AlertCard tone="warn" title={t("unassigned")} count={alerts.unassignedJobsTotal}>
          {alerts.unassignedJobs.length === 0 ? (
            <li className="py-2 text-center text-sm text-ink-muted">{t("unassignedEmpty")}</li>
          ) : (
            alerts.unassignedJobs.map((job) => (
              <Link
                key={job.id}
                href={`/zlecenia/${job.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card px-2 py-1.5 transition-hover:bg-bg/50"
              >
                <span>{job.clientName}</span>
                <span className="shrink-0 text-xs text-ink-muted">
                  {job.scheduledAt
                    ? new Date(job.scheduledAt).toLocaleDateString("pl-PL", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })
                    : t("unassignedNoDate")}
                </span>
              </Link>
            ))
          )}
        </AlertCard>

        <AlertCard
          tone="accent"
          title={t("expiringDocuments")}
          count={alerts.expiringDocumentsTotal}
        >
          {alerts.expiringDocuments.length === 0 ? (
            <li className="py-2 text-center text-sm text-ink-muted">{t("expiringEmpty")}</li>
          ) : (
            alerts.expiringDocuments.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card px-2 py-1.5 transition-hover:bg-bg/50"
              >
                <div>
                  <p className="font-bold text-ink">{doc.label}</p>
                  <p className="text-xs text-ink-muted">{doc.employeeName}</p>
                </div>
                <span className="shrink-0 rounded-card bg-bg px-2 py-0.5 text-xs font-medium text-ink-muted">
                  {formatDaysLeft(doc.daysLeft)}
                </span>
              </div>
            ))
          )}
        </AlertCard>
      </div>
    </section>
  );
}

function AlertCard({
  tone,
  title,
  count,
  children,
}: {
  tone: "warn" | "accent";
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  const toneClass =
    tone === "warn"
      ? "border-warn bg-warn-soft text-warn"
      : "border-accent bg-accent-soft text-accent";
  return (
    <div className={`rounded-card border p-4 shadow-card ${toneClass}`}>
      <h3 className="flex items-center gap-2 font-bold">
        <span className="rounded bg-bg px-2 py-0.5 text-xs font-bold text-ink">{count}</span>
        {title}
      </h3>
      <ul className="mt-3 flex flex-col gap-1">{children}</ul>
    </div>
  );
}

/** Czytelna etykieta dla liczby dni: 0 = „dzisiaj”, 1 = „jutro”, inaczej „za N dni”. */
function formatDaysLeft(daysLeft: number): string {
  if (daysLeft < 0) return `przeterminowany (-${String(Math.abs(daysLeft))}d)`;
  if (daysLeft === 0) return "dzisiaj";
  if (daysLeft === 1) return "jutro";
  return `za ${String(daysLeft)} dni`;
}
