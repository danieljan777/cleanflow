import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { apiIsUp } from "@/lib/api-server";
import { formatDate } from "@/lib/format";
import { requireSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard");
  return { title: t("title") };
}

export default async function DashboardPage() {
  const t = await getTranslations("dashboard");
  const [session, up] = await Promise.all([requireSession(), apiIsUp()]);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("hello", { name: session.user.fullName })}</h1>
      <p className="text-ink-muted">{t("intro")}</p>
      <p>{t("today", { date: formatDate(new Date()) })}</p>
      <section className="rounded-card border border-line bg-surface p-4">
        <h2 className="text-sm text-ink-muted">{t("serverStatus")}</h2>
        <p
          data-testid="api-status"
          data-up={up}
          className={`mt-1 font-bold ${up ? "text-ok" : "text-warn"}`}
        >
          {up ? t("serverOk") : t("serverDown")}
        </p>
      </section>
    </div>
  );
}
