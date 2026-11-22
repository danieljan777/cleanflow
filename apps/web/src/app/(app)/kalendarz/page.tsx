import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  addDays,
  calendarHref,
  type CalendarView,
  dateKey,
  formatDayLabel,
  formatDayLong,
  formatMonthLabel,
  formatWeekRange,
  mondayOf,
  monthGrid,
  parseView,
  safeDateKey,
  shiftAnchor,
  todayKey,
  viewRange,
} from "@/lib/calendar";
import { ConflictBadge } from "@/components/conflict-badge";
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
  conflictIds: string[];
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
const VIEWS: CalendarView[] = ["dzien", "tydzien", "miesiac"];
const BUTTON = "rounded-card border border-line bg-surface px-3 py-2 text-sm hover:bg-bg";
/** Ile zleceń wypisujemy w komórce miesiąca (reszta jako „+N”). */
const MONTH_CELL_JOBS = 2;

function JobCard({
  job,
  employeeName,
  statusLabel,
  conflictLabel,
}: {
  job: Job;
  employeeName: string;
  statusLabel: string;
  /** Ustawione tylko dla zlecenia z kolizją ekip (tekst plakietki). */
  conflictLabel?: string | undefined;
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
        <span className="flex flex-wrap items-center justify-end gap-1">
          {conflictLabel ? <ConflictBadge label={conflictLabel} /> : null}
          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-bold text-accent">
            {statusLabel}
          </span>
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
  searchParams: Promise<{ od?: string; view?: string }>;
}) {
  const t = await getTranslations("calendar");
  const ts = await getTranslations("jobs.status");
  await requireSession();

  const params = await searchParams;
  const view = parseView(params.view);
  const today = todayKey();
  // Dzień-kotwica: dowolny dzień okresu, który pokazujemy (zły lub brak `od` = dziś).
  const anchor = safeDateKey(params.od, today);
  const { from, to } = viewRange(view, anchor);

  const [jobsRes, employeesRes] = await Promise.all([
    apiServerFetch(`/jobs?od=${from}&do=${to}`),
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

  const statusLabel = (job: Job): string => ts(job.status as Parameters<typeof ts>[0]);
  const label = (job: Job): string =>
    job.employeeId ? (employeeName.get(job.employeeId) ?? t("unknownEmployee")) : t("unassigned");
  const card = (job: Job) => (
    <JobCard
      key={job.id}
      job={job}
      employeeName={label(job)}
      statusLabel={statusLabel(job)}
      conflictLabel={job.conflictIds.length > 0 ? t("conflict") : undefined}
    />
  );

  const title =
    view === "dzien"
      ? formatDayLong(anchor)
      : view === "miesiac"
        ? formatMonthLabel(anchor)
        : formatWeekRange(mondayOf(anchor));
  const prevLabel = { dzien: t("prevDay"), tydzien: t("prevWeek"), miesiac: t("prevMonth") }[view];
  const nextLabel = { dzien: t("nextDay"), tydzien: t("nextWeek"), miesiac: t("nextMonth") }[view];
  const viewLabels: Record<CalendarView, string> = {
    dzien: t("viewDay"),
    tydzien: t("viewWeek"),
    miesiac: t("viewMonth"),
  };
  // Zmiana widoku zostaje przy tym samym dniu; „dziś” nie trafia do adresu.
  const keepAnchor = anchor === today ? undefined : anchor;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">{title}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav
            aria-label={t("viewLabel")}
            className="flex overflow-hidden rounded-card border border-line"
          >
            {VIEWS.map((v) => (
              <Link
                key={v}
                href={calendarHref(v, keepAnchor)}
                aria-current={v === view ? "page" : undefined}
                className={`px-3 py-2 text-sm ${v === view ? "bg-accent font-bold text-accent-ink" : "bg-surface hover:bg-bg"}`}
              >
                {viewLabels[v]}
              </Link>
            ))}
          </nav>
          <Link
            href="/zlecenia/nowy"
            className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink"
          >
            {t("newJob")}
          </Link>
        </div>
      </header>

      <nav aria-label={t("periodLabel")} className="flex flex-wrap items-center gap-2">
        <Link href={calendarHref(view, shiftAnchor(view, anchor, -1))} className={BUTTON}>
          <span aria-hidden="true">← </span>
          {prevLabel}
        </Link>
        <Link href={calendarHref(view)} className={BUTTON}>
          {t("today")}
        </Link>
        <Link href={calendarHref(view, shiftAnchor(view, anchor, 1))} className={BUTTON}>
          {nextLabel}
          <span aria-hidden="true"> →</span>
        </Link>
      </nav>

      {view === "dzien" ? (
        <div className="flex max-w-2xl flex-col gap-3">
          {(byDay.get(anchor) ?? []).length === 0 ? (
            <p className="text-sm text-ink-muted">{t("emptyDay")}</p>
          ) : (
            (byDay.get(anchor) ?? []).map(card)
          )}
        </div>
      ) : view === "miesiac" ? (
        <div>
          <div
            aria-hidden="true"
            className="mb-1 grid grid-cols-7 gap-1 text-center text-xs font-bold text-ink-muted"
          >
            {WEEK_DAY_LABELS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthGrid(anchor).map(({ key, inMonth }) => {
              const dayJobs = byDay.get(key) ?? [];
              const long = formatDayLong(key);
              const hasConflict = dayJobs.some((j) => j.conflictIds.length > 0);
              return (
                <Link
                  key={key}
                  href={calendarHref("dzien", key)}
                  aria-label={
                    dayJobs.length > 0
                      ? `${long}, ${t("jobsCount", { count: dayJobs.length })}${
                          hasConflict ? `, ${t("conflictAria")}` : ""
                        }`
                      : long
                  }
                  className={`flex min-h-16 flex-col gap-1 rounded-card border p-1.5 text-left hover:shadow-card-hover md:min-h-28 md:p-2 ${
                    key === today ? "border-accent ring-2 ring-accent" : "border-line"
                  } ${inMonth ? "bg-surface" : "bg-transparent text-ink-muted"}`}
                >
                  <span className="text-sm font-bold">{Number(key.slice(8, 10))}</span>
                  {dayJobs.length > 0 ? (
                    <span className="text-xs font-bold text-accent">
                      <span className="md:hidden">{dayJobs.length}</span>
                      <span className="hidden md:inline">
                        {t("jobsCount", { count: dayJobs.length })}
                      </span>
                    </span>
                  ) : null}
                  {hasConflict ? (
                    <span className="text-xs font-bold text-warn">
                      <span className="md:hidden" aria-hidden="true">
                        !
                      </span>
                      <span className="hidden md:inline">{t("conflict")}</span>
                    </span>
                  ) : null}
                  {dayJobs.length > 0 ? (
                    <ul className="hidden flex-col gap-0.5 text-xs text-ink-muted md:flex">
                      {dayJobs.slice(0, MONTH_CELL_JOBS).map((job) => (
                        <li key={job.id} className="truncate">
                          {job.scheduledAt ? TIME_FORMAT.format(new Date(job.scheduledAt)) : ""}{" "}
                          {job.clientName}
                        </li>
                      ))}
                      {dayJobs.length > MONTH_CELL_JOBS ? (
                        <li>{t("moreJobs", { count: dayJobs.length - MONTH_CELL_JOBS })}</li>
                      ) : null}
                    </ul>
                  ) : null}
                </Link>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => addDays(mondayOf(anchor), i)).map((day) => (
            <div key={day} className="flex flex-col gap-2">
              <h2
                className={`rounded-card px-2 py-1 text-sm font-bold ${
                  day === today ? "bg-accent text-accent-ink" : "text-ink-muted"
                }`}
              >
                <Link href={calendarHref("dzien", day)} className="block hover:underline">
                  {formatDayLabel(day)}
                </Link>
              </h2>
              <div className="flex flex-col gap-2">
                {(byDay.get(day) ?? []).length === 0 ? (
                  <p className="text-sm text-ink-muted">{t("emptyDay")}</p>
                ) : (
                  (byDay.get(day) ?? []).map(card)
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <section className="border-t border-line pt-6">
        <h2 className="font-bold">{t("unscheduledTitle")}</h2>
        {unscheduled.length === 0 ? (
          <p className="mt-3 text-sm text-ink-muted">{t("unscheduledEmpty")}</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {unscheduled.map(card)}
          </div>
        )}
      </section>
    </div>
  );
}
