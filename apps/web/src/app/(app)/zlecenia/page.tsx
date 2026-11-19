import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { JOB_STATUSES } from "@cleanflow/shared";
import { apiServerFetch } from "@/lib/api-server";
import { formatDateTime, formatMoney } from "@/lib/format";
import { requireSession } from "@/lib/session";

interface Job {
  id: string;
  clientName: string;
  status: (typeof JOB_STATUSES)[number];
  scheduledAt: string | null;
  priceCents: number;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("jobs");
  return { title: t("title") };
}

export default async function JobsPage() {
  const t = await getTranslations("jobs");
  const ts = await getTranslations("jobs.status");
  await requireSession();
  const res = await apiServerFetch("/jobs");
  const jobs = res.ok ? ((await res.json()) as Job[]) : [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">{t("intro")}</p>
        </div>
        <Link
          href="/zlecenia/nowy"
          className="rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink"
        >
          {t("new")}
        </Link>
      </header>

      {jobs.length === 0 ? (
        <p className="text-ink-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {jobs.map((j) => (
            <li key={j.id}>
              <Link
                href={`/zlecenia/${j.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface px-4 py-3 shadow-card transition-shadow hover:shadow-card-hover"
              >
                <span className="font-bold">
                  {j.clientName}
                  <span className="ml-2 font-normal text-ink-muted">{ts(j.status)}</span>
                </span>
                <span className="text-sm text-ink-muted">
                  {j.scheduledAt ? formatDateTime(j.scheduledAt) : t("notScheduled")} ·{" "}
                  {formatMoney(j.priceCents)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
