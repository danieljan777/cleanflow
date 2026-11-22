import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiServerFetch } from "@/lib/api-server";
import { formatDateInSentence, formatTimeRange } from "@/lib/format";
import { requireSession } from "@/lib/session";
import type { JobClientOption, JobEmployeeOption, JobServiceOption } from "../job-fields";
import { JobDetail, type JobDetailData } from "./job-detail";

interface ConflictingJob {
  id: string;
  clientName: string;
  scheduledAt: string | null;
  durationMinutes: number | null;
}

/**
 * Szczegóły kolidujących zleceń (klient, termin) – API zwraca samo `conflictIds`. Dociągamy
 * listę tylko wtedy, gdy kolizja istnieje; błąd pobrania nie psuje strony (ostrzeżenie znika).
 */
async function loadConflicts(ids: readonly string[]): Promise<ConflictingJob[]> {
  if (ids.length === 0) return [];
  const res = await apiServerFetch("/jobs");
  if (!res.ok) return [];
  const all = (await res.json()) as ConflictingJob[];
  return all
    .filter((j) => ids.includes(j.id))
    .sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""));
}

async function loadJob(id: string): Promise<JobDetailData | null> {
  const res = await apiServerFetch(`/jobs/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /jobs/${id}: ${String(res.status)}`);
  return (await res.json()) as JobDetailData;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const job = await loadJob(id);
  return { title: job?.clientName ?? "Zlecenie" };
}

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("jobs.conflict");
  await requireSession();
  const [job, clientsRes, employeesRes, servicesRes] = await Promise.all([
    loadJob(id),
    apiServerFetch("/clients"),
    apiServerFetch("/employees"),
    apiServerFetch("/services"),
  ]);
  if (!job) notFound();
  const clients = clientsRes.ok ? ((await clientsRes.json()) as JobClientOption[]) : [];
  const employees = employeesRes.ok ? ((await employeesRes.json()) as JobEmployeeOption[]) : [];
  const services = servicesRes.ok ? ((await servicesRes.json()) as JobServiceOption[]) : [];
  const conflicts = await loadConflicts(job.conflictIds);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10">
      <h1 className="text-2xl font-bold">{job.clientName}</h1>
      {conflicts.length > 0 ? (
        <section
          role="status"
          aria-labelledby="conflict-heading"
          data-testid="conflict-notice"
          className="-mt-6 rounded-card border border-warn bg-warn-soft p-4"
        >
          <h2 id="conflict-heading" className="font-bold text-warn">
            {t("heading")}
          </h2>
          <ul className="mt-2 flex flex-col gap-1">
            {conflicts.map((c) => (
              <li key={c.id}>
                <Link href={`/zlecenia/${c.id}`} className="font-bold text-ink underline">
                  {c.clientName}
                </Link>
                {c.scheduledAt
                  ? `, ${formatDateInSentence(c.scheduledAt)}, ${formatTimeRange(c.scheduledAt, c.durationMinutes)}`
                  : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <JobDetail
        key={job.id}
        job={job}
        clients={clients}
        employees={employees}
        services={services}
      />
    </div>
  );
}
