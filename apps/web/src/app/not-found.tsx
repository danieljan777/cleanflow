import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notFound");
  return { title: t("title") };
}

/** Własna strona 404 – domyślna strona Next.js ma style inline blokowane przez CSP. */
export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-4 p-6">
      <p className="font-mono text-sm text-ink-muted">404</p>
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-ink-muted">{t("text")}</p>
      <Link href="/pulpit" className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink">
        {t("back")}
      </Link>
    </main>
  );
}
