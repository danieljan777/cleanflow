import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  addDays,
  dateKey,
  formatDayLabel,
  formatWeekRange,
  mondayOf,
  safeDateKey,
  todayKey,
} from "@/lib/calendar";
import { TIME_ZONE } from "@/i18n/config";
import { apiServerFetch } from "@/lib/api-server";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/lib/session";

interface Job {
  id: string;
  clientName: string;
  employeeId: string | null;
  status: string;
  scheduledAt: string | null;
  priceCents: number;
}
interface Employee {
  id: string;
  fullName: string;
}

const TIME_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});

function JobCard({
  job,
  employeeName,
  statusLabel,
}: {
  job: Job;
  employeeName: string;
  statusLabel: string;
}) {
  return (
    <Link
      href={`/zlecenia/${job.id}`}
      className="flex flex-col gap-1 rounded-card bg-surface p-3 text-sm shadow-card transition-shadow hover:shadow-card-hover"
    >
      <div className="flex items-center justify-between gap-2">
        {job.scheduledAt ? (
          <span className="font-mono font-bold">
            {TIME_FORMAT.format(new Date(job.scheduledAt))}
          </span>
        ) : null}
        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-bold text-accent">
          {statusLabel}
        </span>
      </div>
      <p className="font-bold">{job.clientName}</p>
      <p className="text-ink-muted">{employeeName}</p>
      <p className="text-ink-muted">{formatMoney(job.priceCents)}</p>
    </Link>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("calendar");
  return { title: t("title") };
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ od?: string }>;
}) {
  const t = await getTranslations("calendar");
  const ts = await getTranslations("jobs.status");
  await requireSession();

  const params = await searchParams;
  const monday = mondayOf(safeDateKey(params.od, todayKey()));
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  const [jobsRes, employeesRes] = await Promise.all([
    apiServerFetch("/jobs"),
    apiServerFetch("/employees"),
  ]);
  const jobs = jobsRes.ok ? ((await jobsRes.json()) as Job[]) : [];
  const employees = employeesRes.ok ? ((await employeesRes.json()) as Employee[]) : [];
  const employeeName = new Map(employees.map((e) => [e.id, e.fullName]));

  const byDay = new Map<string, Job[]>();
  const unscheduled: Job[] = [];
  for (const job of jobs) {
    if (!job.scheduledAt) {
      unscheduled.push(job);
      continue;
    }
    const key = dateKey(job.scheduledAt);
    const list = byDay.get(key) ?? [];
    list.push(job);
    byDay.set(key, list);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""));
  }

  const today = todayKey();

  function label(job: Job): string {
    return job.employeeId
      ? (employeeName.get(job.employeeId) ?? t("unknownEmployee"))
      : t("unassigned");
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">{formatWeekRange(monday)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/kalendarz?od=${addDays(monday, -7)}`}
            className="rounded-card border border-line px-3 py-2 text-sm"
          >
            {t("prevWeek")}
          </Link>
          <Link href="/kalendarz" className="rounded-card border border-line px-3 py-2 text-sm">
            {t("today")}
          </Link>
          <Link
            href={`/kalendarz?od=${addDays(monday, 7)}`}
            className="rounded-card border border-line px-3 py-2 text-sm"
          >
            {t("nextWeek")}
          </Link>
          <Link
            href="/zlecenia/nowy"
            className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink"
          >
            {t("newJob")}
          </Link>
        </div>
      </header>

      <div className="grid gap-3 md:grid-cols-7">
        {days.map((day) => (
          <div key={day} className="flex flex-col gap-2">
            <h2
              className={`rounded-card px-2 py-1 text-sm font-bold ${
                day === today ? "bg-accent text-accent-ink" : "text-ink-muted"
              }`}
            >
              {formatDayLabel(day)}
            </h2>
            <div className="flex flex-col gap-2">
              {(byDay.get(day) ?? []).length === 0 ? (
                <p className="text-sm text-ink-muted">{t("emptyDay")}</p>
              ) : (
                (byDay.get(day) ?? []).map((job) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    employeeName={label(job)}
                    statusLabel={ts(job.status as Parameters<typeof ts>[0])}
                  />
                ))
              )}
            </div>
          </div>
        ))}
      </div>

      <section className="flex flex-col gap-2 border-t border-line pt-6">
        <h2 className="font-bold">{t("unscheduledTitle")}</h2>
        {unscheduled.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("unscheduledEmpty")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {unscheduled.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                employeeName={label(job)}
                statusLabel={ts(job.status as Parameters<typeof ts>[0])}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
