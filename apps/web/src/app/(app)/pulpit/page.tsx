import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { apiIsUp, apiServerFetch } from "@/lib/api-server";
import Link from "next/link";
import { formatDate } from "@/lib/format";
import { LOW_RECOVERY_CODES } from "@/lib/mfa-reminder";
import { requireSession } from "@/lib/session";
import { DashboardAlerts } from "@/components/dashboard/alerts";
import { DashboardKpis } from "@/components/dashboard/kpis";
import type { Dashboard } from "@/components/dashboard/dashboard-data";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard");
  return { title: t("title") };
}

export default async function DashboardPage() {
  const t = await getTranslations("dashboard");
  const tr = await getTranslations("mfaReminder");
  const tj = await getTranslations("jobs");
  const tc = await getTranslations("clients");
  const te = await getTranslations("errors");
  const [session, up] = await Promise.all([requireSession(), apiIsUp()]);

  let data: Dashboard | null = null;
  try {
    const res = await apiServerFetch("/dashboard");
    if (res.ok) data = (await res.json()) as Dashboard;
  } catch {
    // Błąd sieci – zamiast wskaźników pokazujemy komunikat poniżej.
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="text-2xl font-bold">{t("hello", { name: session.user.fullName })}</h1>
          <p className="mt-1 text-ink-muted">{t("today", { date: formatDate(new Date()) })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/zlecenia/nowy"
            className="rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink"
          >
            {tj("new")}
          </Link>
          <Link
            href="/klienci/nowy"
            className="rounded-card border border-line bg-surface px-4 py-2.5 font-bold"
          >
            {tc("new")}
          </Link>
        </div>
      </header>

      {session.mfa.enabled && session.mfa.recoveryCodesLeft <= LOW_RECOVERY_CODES ? (
        <p
          data-testid="low-codes"
          className="rounded-card border border-warn bg-warn-soft p-3 text-sm text-warn"
        >
          {tr("lowCodes", { count: session.mfa.recoveryCodesLeft })}{" "}
          <Link href="/konto/bezpieczenstwo" className="font-bold underline">
            {tr("lowCodesAction")}
          </Link>
        </p>
      ) : null}

      {data ? (
        <>
          <DashboardAlerts data={data} />
          <DashboardKpis data={data} />
        </>
      ) : (
        <p className="rounded-card border border-warn bg-warn-soft p-3 text-warn">
          {te("network")}
        </p>
      )}

      <p className="flex items-center gap-2 text-sm text-ink-muted">
        <span aria-hidden="true" className={`size-2 rounded-full ${up ? "bg-ok" : "bg-warn"}`} />
        {t("serverStatus")}:
        <span
          data-testid="api-status"
          data-up={up}
          className={`font-bold ${up ? "text-ok" : "text-warn"}`}
        >
          {up ? t("serverOk") : t("serverDown")}
        </span>
      </p>
    </div>
  );
}
