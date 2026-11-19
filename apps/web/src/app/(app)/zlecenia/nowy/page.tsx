import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";
import type { JobClientOption, JobEmployeeOption, JobServiceOption } from "../job-fields";
import { NewJobForm } from "./new-job-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("jobs");
  return { title: `${t("new")} – ${t("title")}` };
}

export default async function NewJobPage() {
  const t = await getTranslations("jobs");
  await requireSession();
  const [clientsRes, employeesRes, servicesRes] = await Promise.all([
    apiServerFetch("/clients"),
    apiServerFetch("/employees"),
    apiServerFetch("/services"),
  ]);
  const clients = clientsRes.ok ? ((await clientsRes.json()) as JobClientOption[]) : [];
  const employees = employeesRes.ok ? ((await employeesRes.json()) as JobEmployeeOption[]) : [];
  const services = servicesRes.ok ? ((await servicesRes.json()) as JobServiceOption[]) : [];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("new")}</h1>
      <NewJobForm clients={clients} employees={employees} services={services} />
    </div>
  );
}
