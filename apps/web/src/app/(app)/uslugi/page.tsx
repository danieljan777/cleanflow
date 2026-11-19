import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatMoney } from "@/lib/format";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";

interface Service {
  id: string;
  name: string;
  unit: "m2" | "godzina" | "sztuka" | "okno";
  basePriceCents: number;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("services");
  return { title: t("title") };
}

export default async function ServicesPage() {
  const t = await getTranslations("services");
  const tu = await getTranslations("services.unit");
  await requireSession();
  const res = await apiServerFetch("/services");
  const services = res.ok ? ((await res.json()) as Service[]) : [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">{t("intro")}</p>
        </div>
        <Link
          href="/uslugi/nowa"
          className="rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink"
        >
          {t("new")}
        </Link>
      </header>

      {services.length === 0 ? (
        <p className="text-ink-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {services.map((s) => (
            <li key={s.id}>
              <Link
                href={`/uslugi/${s.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface px-4 py-3 shadow-card transition-shadow hover:shadow-card-hover"
              >
                <span className="font-bold">{s.name}</span>
                <span className="text-sm text-ink-muted">
                  {formatMoney(s.basePriceCents)} / {tu(s.unit)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
