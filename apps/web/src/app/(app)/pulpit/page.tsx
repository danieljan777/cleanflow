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
  const [session, up] = await Promise.all([requireSession(), apiIsUp()]);

  let data: Dashboard | null = null;
  try {
    const res = await apiServerFetch("/dashboard");
    if (res.ok) data = (await res.json()) as Dashboard;
  } catch {
    // Sieciowy błąd – sekcje wskaźników dla np. braku połączenia nie renderujemy.
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("hello", { name: session.user.fullName })}</h1>
      <p className="text-ink-muted">{t("intro")}</p>
      {session.mfa.enabled && session.mfa.recoveryCodesLeft <= LOW_RECOVERY_CODES ? (
        <p data-testid="low-codes" className="rounded-card bg-surface p-3 text-sm shadow-card">
          {tr("lowCodes", { count: session.mfa.recoveryCodesLeft })}{" "}
          <Link href="/konto/bezpieczenstwo" className="text-accent underline">
            {tr("lowCodesAction")}
          </Link>
        </p>
      ) : null}
      <p>{t("today", { date: formatDate(new Date()) })}</p>
      <section className="rounded-card bg-surface p-4 shadow-card">
        <h2 className="text-sm text-ink-muted">{t("serverStatus")}</h2>
        <p
          data-testid="api-status"
          data-up={up}
          className={`mt-1 font-bold ${up ? "text-ok" : "text-warn"}`}
        >
          {up ? t("serverOk") : t("serverDown")}
        </p>
      </section>

      {data ? (
        <>
          <DashboardKpis data={data} />
          <DashboardAlerts data={data} />
        </>
      ) : null}
    </div>
  );
}
