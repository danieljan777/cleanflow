import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";
import type { JobClientOption, JobEmployeeOption, JobServiceOption } from "../job-fields";
import { JobDetail, type JobDetailData } from "./job-detail";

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

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10">
      <h1 className="text-2xl font-bold">{job.clientName}</h1>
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
