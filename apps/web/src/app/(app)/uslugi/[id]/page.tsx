import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";
import { ServiceDetail, type ServiceDetailData } from "./service-detail";

async function loadService(id: string): Promise<ServiceDetailData | null> {
  const res = await apiServerFetch(`/services/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /services/${id}: ${String(res.status)}`);
  return (await res.json()) as ServiceDetailData;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const service = await loadService(id);
  return { title: service?.name ?? "Usługa" };
}

export default async function ServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession();
  const service = await loadService(id);
  if (!service) notFound();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10">
      <h1 className="text-2xl font-bold">{service.name}</h1>
      <ServiceDetail key={service.id} service={service} />
    </div>
  );
}
