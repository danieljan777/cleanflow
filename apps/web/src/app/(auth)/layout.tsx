import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

/** Ekrany konta (logowanie, rejestracja, hasło): wyśrodkowana karta, bez menu aplikacji. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("app");
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <Link href="/logowanie" className="text-2xl font-bold text-accent">
        {t("name")}
      </Link>
      <div className="w-full max-w-md rounded-card border border-line bg-surface p-6 shadow-sm">
        {children}
      </div>
    </main>
  );
}
