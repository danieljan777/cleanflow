import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";

interface Client {
  id: string;
  kind: "individual" | "company";
  name: string;
  email: string | null;
  phone: string | null;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("clients");
  return { title: t("title") };
}

export default async function ClientsPage() {
  const t = await getTranslations("clients");
  await requireSession();
  const res = await apiServerFetch("/clients");
  const clients = res.ok ? ((await res.json()) as Client[]) : [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">{t("intro")}</p>
        </div>
        <Link
          href="/klienci/nowy"
          className="rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink"
        >
          {t("new")}
        </Link>
      </header>

      {clients.length === 0 ? (
        <p className="text-ink-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {clients.map((c) => (
            <li key={c.id}>
              <Link
                href={`/klienci/${c.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface px-4 py-3 shadow-card transition-shadow hover:shadow-card-hover"
              >
                <span className="font-bold">{c.name}</span>
                <span className="text-sm text-ink-muted">{c.email ?? c.phone ?? ""}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
