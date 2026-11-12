"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";
import { NAV_ITEMS } from "./nav-items";
import { SessionBar } from "./session-bar";

/**
 * Układ aplikacji z prototypu: menu boczne (na telefonie wysuwane przyciskiem), pasek górny,
 * treść. Link „Przejdź do treści” dla osób korzystających z klawiatury i czytników ekranu.
 */
export function AppShell({
  children,
  user,
  tenant,
  tenants,
  banner,
}: {
  children: ReactNode;
  /** Przypomnienie nad treścią (np. o 2FA) – renderowane po stronie serwera. */
  banner?: ReactNode;
  user: { fullName: string };
  tenant: { id: string; name: string };
  tenants: { id: string; name: string }[];
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const navId = useId();

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr] print:block">
      <a
        href="#tresc"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-card focus:bg-surface focus:px-3 focus:py-2"
      >
        {t("app.skipToContent")}
      </a>

      <header className="flex items-center justify-between border-b border-line bg-surface px-4 py-3 md:hidden print:hidden">
        <span className="text-lg font-bold text-accent">{t("app.name")}</span>
        <button
          type="button"
          className="rounded-card border border-line px-3 py-2 text-sm"
          aria-expanded={open}
          aria-controls={navId}
          onClick={() => {
            setOpen((v) => !v);
          }}
        >
          {open ? t("nav.close") : t("nav.open")}
        </button>
      </header>

      <nav
        id={navId}
        aria-label={t("nav.label")}
        className={`${open ? "block" : "hidden"} border-b border-line bg-surface md:block md:min-h-dvh md:border-b-0 md:border-r print:hidden`}
      >
        <div className="hidden px-5 py-5 text-xl font-bold text-accent md:block">
          {t("app.name")}
        </div>
        <ul className="flex flex-col gap-1 p-3">
          {NAV_ITEMS.map((item) => {
            const label = t(`nav.${item.key}`);
            if (item.href === null) {
              return (
                <li key={item.key}>
                  <span
                    aria-disabled="true"
                    className="flex items-center justify-between rounded-card px-3 py-2 text-ink-muted"
                  >
                    {label}
                    <span className="rounded bg-bg px-1.5 py-0.5 text-xs">{t("nav.soon")}</span>
                  </span>
                </li>
              );
            }
            const active = pathname === item.href;
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  // Po wyborze strony menu na telefonie się zamyka.
                  onClick={() => {
                    setOpen(false);
                  }}
                  className={`block rounded-card px-3 py-2 ${active ? "bg-accent-soft font-bold text-accent" : "hover:bg-bg"}`}
                >
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="flex min-w-0 flex-col">
        <SessionBar user={user} tenant={tenant} tenants={tenants} />
        {banner}
        <main id="tresc" className="p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
