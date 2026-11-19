import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";

interface Employee {
  id: string;
  fullName: string;
  employmentType: "umowa_o_prace" | "zlecenie" | "b2b" | "inne";
  active: boolean;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("employees");
  return { title: t("title") };
}

export default async function EmployeesPage() {
  const t = await getTranslations("employees");
  const te = await getTranslations("employees.employmentType");
  await requireSession();
  const res = await apiServerFetch("/employees");
  const employees = res.ok ? ((await res.json()) as Employee[]) : [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-ink-muted">{t("intro")}</p>
        </div>
        <Link
          href="/pracownicy/nowy"
          className="rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink"
        >
          {t("new")}
        </Link>
      </header>

      {employees.length === 0 ? (
        <p className="text-ink-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {employees.map((e) => (
            <li key={e.id}>
              <Link
                href={`/pracownicy/${e.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface px-4 py-3 shadow-card transition-shadow hover:shadow-card-hover"
              >
                <span className="font-bold">
                  {e.fullName}
                  {!e.active ? (
                    <span className="ml-2 font-normal text-ink-muted">{t("inactiveBadge")}</span>
                  ) : null}
                </span>
                <span className="text-sm text-ink-muted">{te(e.employmentType)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
