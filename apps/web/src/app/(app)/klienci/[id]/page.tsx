import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";
import { ClientDetail, type ClientDetailData } from "./client-detail";

async function loadClient(id: string): Promise<ClientDetailData | null> {
  const res = await apiServerFetch(`/clients/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /clients/${id}: ${String(res.status)}`);
  return (await res.json()) as ClientDetailData;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const client = await loadClient(id);
  return { title: client?.name ?? "Klient" };
}

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession();
  const client = await loadClient(id);
  if (!client) notFound();
  // Dla TS: notFound() rzuca, ale nie zwraca `never` w typach Next – poniżej mamy już klienta.
  const t = await getTranslations("clients");
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10">
      <h1 className="text-2xl font-bold">{client.name}</h1>
      <ClientDetail key={client.id} client={client} />
      <p className="sr-only">{t("title")}</p>
    </div>
  );
}
