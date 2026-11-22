import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { JobStatus } from "@cleanflow/shared";
import { ConflictBadge } from "@/components/conflict-badge";
import { TIME_ZONE } from "@/i18n/config";
import { apiServerFetch } from "@/lib/api-server";
import { addDays, dateKey, todayKey } from "@/lib/calendar";
import { formatMoney, formatTimeRange } from "@/lib/format";
import { requireSession } from "@/lib/session";

interface Job {
  id: string;
  clientName: string;
  employeeId: string | null;
  status: JobStatus;
  scheduledAt: string | null;
  durationMinutes: number | null;
  priceCents: number;
  conflictIds: string[];
}

interface Employee {
  id: string;
  fullName: string;
}

const DONE: readonly JobStatus[] = ["zakonczone", "rozliczone"];

/** Kolor statusu niesie tylko podpowiedź – znaczenie zawsze jest też w treści plakietki. */
const STATUS_BADGE: Record<JobStatus, string> = {
  nowe: "border border-line bg-bg text-ink",
  zaplanowane: "bg-accent-soft text-accent",
  w_drodze: "bg-accent text-accent-ink",
  w_realizacji: "bg-accent text-accent-ink",
  do_akceptacji: "border border-warn bg-warn-soft text-warn",
  zakonczone: "border border-ok bg-surface text-ok",
  rozliczone: "border border-ok bg-surface text-ok",
};

const DAY_FORMAT = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** Rosnąco po terminie; zlecenia bez terminu na końcu. */
function byDateAsc(a: Job, b: Job): number {
  if (a.scheduledAt === b.scheduledAt) return 0;
  if (a.scheduledAt === null) return 1;
  if (b.scheduledAt === null) return -1;
  return a.scheduledAt.localeCompare(b.scheduledAt);
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("jobs");
  return { title: t("title") };
}

export default async function JobsPage() {
  const t = await getTranslations("jobs");
  const ts = await getTranslations("jobs.status");
  await requireSession();
  const [res, employeesRes] = await Promise.all([
    apiServerFetch("/jobs"),
    apiServerFetch("/employees"),
  ]);
  const jobs = res.ok ? ((await res.json()) as Job[]) : [];
  const employees = employeesRes.ok ? ((await employeesRes.json()) as Employee[]) : [];
  const employeeName = new Map(employees.map((e) => [e.id, e.fullName]));

  const today = todayKey();
  const tomorrow = addDays(today, 1);

  // „Do zrobienia” – najbliższe terminy na górze; „Zrealizowane” – od najświeższych.
  const open = jobs.filter((j) => !DONE.includes(j.status)).sort(byDateAsc);
  const done = jobs.filter((j) => DONE.includes(j.status)).sort((a, b) => -byDateAsc(a, b));

  const whenLabel = (j: Job): { day: string; time: string; emphasis: boolean } | null => {
    if (!j.scheduledAt) return null;
    const key = dateKey(j.scheduledAt);
    const at = new Date(j.scheduledAt);
    const day =
      key === today ? t("today") : key === tomorrow ? t("tomorrow") : DAY_FORMAT.format(at);
    return {
      day,
      time: formatTimeRange(j.scheduledAt, j.durationMinutes),
      emphasis: key === today,
    };
  };

  const section = (id: string, title: string, list: Job[], showUnassigned: boolean) =>
    list.length === 0 ? null : (
      <section key={id} aria-labelledby={`jobs-${id}`}>
        <h2
          id={`jobs-${id}`}
          className="flex items-baseline gap-2 border-b border-line px-4 py-3 font-bold"
        >
          {title}
          <span className="text-sm font-normal text-ink-muted">{list.length}</span>
        </h2>
        <ul className="divide-y divide-line">
          {list.map((j) => {
            const when = whenLabel(j);
            const assignee = j.employeeId ? (employeeName.get(j.employeeId) ?? null) : null;
            return (
              <li key={j.id}>
                <Link
                  href={`/zlecenia/${j.id}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-bg md:grid-cols-[minmax(0,1fr)_11rem_8.5rem_7rem]"
                >
                  <span className="order-1 min-w-0 md:order-none">
                    <span className="block truncate font-bold">{j.clientName}</span>
                    {assignee ? (
                      <span className="block truncate text-sm text-ink-muted">{assignee}</span>
                    ) : showUnassigned ? (
                      <span className="block text-sm font-bold text-warn">{t("unassigned")}</span>
                    ) : null}
                    {j.conflictIds.length > 0 ? (
                      <span className="mt-0.5 block">
                        <ConflictBadge
                          label={t("conflict.badge")}
                          title={t("conflict.badgeTitle")}
                        />
                      </span>
                    ) : null}
                  </span>
                  <span className="order-3 text-sm text-ink-muted md:order-none">
                    {when ? (
                      <>
                        <span className={when.emphasis ? "font-bold text-accent" : undefined}>
                          {when.day}
                        </span>
                        {", "}
                        <span className="font-mono">{when.time}</span>
                      </>
                    ) : (
                      t("notScheduled")
                    )}
                  </span>
                  <span className="order-4 justify-self-end md:order-none md:justify-self-start">
                    <span
                      className={`inline-block rounded-card px-2 py-0.5 text-sm ${STATUS_BADGE[j.status]}`}
                    >
                      {ts(j.status)}
                    </span>
                  </span>
                  <span className="order-2 text-right font-bold tabular-nums md:order-none">
                    {formatMoney(j.priceCents)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    );

  return (
    <div className="flex max-w-5xl flex-col gap-6">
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
        <div className="flex flex-col divide-y divide-line rounded-card bg-surface shadow-card">
          {section("open", t("sectionOpen"), open, true)}
          {section("done", t("sectionDone"), done, false)}
        </div>
      )}
    </div>
  );
}
