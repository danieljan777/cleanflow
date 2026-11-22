import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  addDays,
  dateKey,
  formatDayLabel,
  formatMonthLabel,
  formatWeekRange,
  mondayOf,
  safeDateKey,
  todayKey,
  toKey,
} from "@/lib/calendar";
import { TIME_ZONE } from "@/i18n/config";
import { apiServerFetch } from "@/lib/api-server";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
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

const WEEK_DAY_LABELS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];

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

type View = "tydzień" | "dzień" | "miesiąc";

function parseView(value: string | undefined): View {
  if (value === "dzień" || value === "miesiąc") return value;
  return "tydzień";
}

function parseDateKey(value: string | undefined): string {
  return safeDateKey(value, todayKey());
}

function parseMonthKey(value: string | undefined): string {
  const d = parseDateKey(value);
  return d.slice(0, 7);
}

function formatMonthLabelISO(isoMonth: string): string {
  const [y, m] = isoMonth.split("-").map(Number);
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: TIME_ZONE,
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, 1, 12)));
}

function lastDayOfMonth(isoMonth: string): string {
  const [y, m] = isoMonth.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0, 12));
  return toKey(d);
}

function getMonthGrid(isoMonth: string): { key: string; inMonth: boolean }[] {
  const first = firstDayOfMonth(isoMonth);
  const result: { key: string; inMonth: boolean }[] = [];
  let cursor = startOfWeek(first);
  for (let i = 0; i < 42; i += 1) {
    result.push({ key: cursor, inMonth: cursor.startsWith(isoMonth) });
    cursor = addDays(cursor, 1);
  }
  return result;
}

function startOfWeek(key: string): string {
  return mondayOf(key);
}

function firstDayOfMonth(isoMonth: string): string {
  const [y, m] = isoMonth.split("-").map(Number);
  return toKey(new Date(Date.UTC(y, m - 1, 1, 12)));
}

function monthOffset(isoMonth: string, delta: number): string {
  const [y, m] = isoMonth.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1, 12));
  return toKey(d);
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    od?: string;
    m?: string;
    view?: string;
  }>;
}) {
  const t = await getTranslations("calendar");
  const ts = await getTranslations("jobs.status");
  await requireSession();

  const params = await searchParams;
  const view = parseView(params.view);
  const dateKeyRaw = params.od;
  const monthKeyRaw = params.m;

  let activeKey: string;
  let activeMonth: string;

  if (view === "dzień") {
    activeKey = parseDateKey(dateKeyRaw);
    activeMonth = activeKey.slice(0, 7);
  } else if (view === "miesiąc") {
    activeMonth = parseMonthKey(monthKeyRaw) ?? todayKey().slice(0, 7);
    activeKey = activeMonth + "-01";
  } else {
    activeKey = parseDateKey(dateKeyRaw);
    activeMonth = activeKey.slice(0, 7);
  }

  const monday = mondayOf(activeKey);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const jobsUrl =
    view !== "tydzień"
      ? `/jobs?od=${firstDayOfMonth(activeMonth)}&do=${lastDayOfMonth(activeMonth)}`
      : `/jobs?od=${addDays(monday, -6)}&do=${addDays(monday, 6)}`;

  const [jobsRes, employeesRes] = await Promise.all([
    apiServerFetch(jobsUrl),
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

  const dayPrev = addDays(activeKey, -1);
  const dayNext = addDays(activeKey, 1);
  const weekPrev = toKey(new Date(Date.UTC(activeKey.slice(0, 4), activeKey.slice(5, 7) - 1, 1, 12)));
  const weekNext = toKey(new Date(Date.UTC(activeKey.slice(0, 4), activeKey.slice(5, 7) + 1, 1, 12)));
  const monthPrev = monthOffset(activeMonth, -1);
  const monthNext = monthOffset(activeMonth, 1);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">
            {view === "dzień"
              ? formatDate(new Date(`${activeKey}T12:00:00`))
              : view === "miesiąc"
              ? formatMonthLabel(activeMonth)
              : formatWeekRange(monday)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {view !== "dzień" ? (
            <Link
              href={`/kalendarz?view=dzien&od=${dayPrev}`}
              className="rounded-card border border-line px-3 py-2 text-sm"
            >
              {t("prevDay")}
            </Link>
          ) : null}
          {view === "dzień" ? (
            <Link href={`/kalendarz?od=${dayPrev}`} className="rounded-card border border-line px-3 py-2 text-sm">
              {t("prevWeek")}
            </Link>
          ) : null}
          <Link href="/kalendarz" className="rounded-card border border-line px-3 py-2 text-sm">
            {t("today")}
          </Link>
          {view !== "dzień" ? (
            <Link href={`/kalendarz?view=dzien&od=${dayNext}`} className="rounded-card border border-line px-3 py-2 text-sm">
              {t("nextDay")}
            </Link>
          ) : null}
          {view !== "dzień" ? (
            <Link href={`/kalendarz?od=${weekPrev}`} className="rounded-card border border-line px-3 py-2 text-sm">
              {t("prevWeek")}
            </Link>
          ) : null}
          {view !== "dzień" ? (
            <Link href={`/kalendarz?od=${weekNext}`} className="rounded-card border border-line px-3 py-2 text-sm">
              {t("nextWeek")}
            </Link>
          ) : null}
          {view !== "dzień" ? (
            <Link href={`/kalendarz?m=${monthPrev}`} className="rounded-card border border-line px-3 py-2 text-sm">
              {t("prevMonth")}
            </Link>
          ) : null}
          {view !== "dzień" ? (
            <Link href={`/kalendarz?m=${monthNext}`} className="rounded-card border border-line px-3 py-2 text-sm">
              {t("nextMonth")}
            </Link>
          ) : null}
          <Link
            href="/zlecenia/nowy"
            className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink"
          >
            {t("newJob")}
          </Link>
        </div>
      </header>

      {view === "dzień" ? (
        <section className="rounded-card bg-surface p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{formatDate(new Date(`${activeKey}T12:00:00`))}</h2>
              <p className="text-ink-muted">{t("dayView", { date: formatDate(new Date(`${activeKey}T12:00:00`)) })}</p>
            </div>
            <Link href={`/kalendarz?od=${activeKey}`} className="text-sm text-accent underline">
              {t("dayViewToWeek")}
            </Link>
          </div>
          <div className="mt-4 flex flex-col gap-3">
            {(byDay.get(activeKey) ?? []).length === 0 ? (
              <p className="text-sm text-ink-muted">{t("emptyDay")}</p>
            ) : (
              (byDay.get(activeKey) ?? [])
                .slice()
                .sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""))
                .map((job) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    employeeName={label(job)}
                    statusLabel={ts(job.status as Parameters<typeof ts>[0])}
                  />
                ))
            )}
          </div>
          {unscheduled.length > 0 ? (
            <section className="mt-4 border-t border-line pt-6">
              <h2 className="font-bold">{t("unscheduledTitle")}</h2>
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
            </section>
          ) : null}
        </section>
      ) : view === "miesiąc" ? (
        <section className="rounded-card bg-surface p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{formatMonthLabel(activeMonth)}</h2>
              <p className="text-ink-muted">{t("monthView", { month: formatMonthLabel(activeMonth) })}</p>
            </div>
            <Link href={`/kalendarz?m=${monthPrev}`} className="text-sm text-accent underline">
              {t("prevMonth")}
            </Link>
          </div>
          <div className="mt-4 grid gap-2 md:grid-cols-7">
            {WEEK_DAY_LABELS.map((label) => (
              <div key={label} className="flex flex-col items-center">
                <h3 className="text-xs font-bold text-ink-muted">{label}</h3>
                <div className="flex flex-col gap-2">
                  {getMonthGrid(activeMonth).map(({ key, inMonth }) => {
                    const dayJobs = byDay.get(key) ?? [];
                    const isTodayDay = key === today;
                    return (
                      <div
                        key={key}
                        className={`flex flex-col gap-1 rounded-card p-2 text-center ${isTodayDay ? "bg-accent text-accent-ink" : inMonth ? "text-ink" : "text-ink-muted"}`}
                      >
                        <span className="text-sm font-bold">{key.slice(8, 10)}</span>
                        {(dayJobs.length > 0 ? (
                          <div className="flex flex-col gap-1 pl-1 text-xs">
                            {dayJobs.slice(0, 3).map((job) => (
                              <div key={job.id} className="flex items-center justify-between gap-2">
                                <span className="text-ink-muted text-xs">
                                  {formatDateTime(job.scheduledAt)}
                                </span>
                                <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-bold text-accent">
                                  {ts(job.status as Parameters<typeof ts>[0])}
                                </span>
                              </div>
                            ))}
                            {dayJobs.length > 3 ? (
                              <p className="text-xs text-ink-muted">
                                {t("moreJobs", { count: dayJobs.length - 3 })}
                              </p>
                            ) : null}
                          </div>
                        ) : null)}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {unscheduled.length > 0 ? (
            <section className="mt-4 border-t border-line pt-6">
              <h2 className="font-bold">{t("unscheduledTitle")}</h2>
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
            </section>
          ) : null}
        </section>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-7">
            {days.map((day) => (
              <div key={day} className="flex flex-col gap-2">
                <h2
                  className={`rounded-card px-2 py-1 text-sm font-bold ${
                    day === today
                      ? "bg-accent text-accent-ink"
                      : "text-ink-muted"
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
          {unscheduled.length > 0 ? (
            <section className="mt-4 border-t border-line pt-6">
              <h2 className="font-bold">{t("unscheduledTitle")}</h2>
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
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
