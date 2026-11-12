"use client";

import { useTranslations } from "next-intl";

/** Błąd strony w części aplikacji (np. API chwilowo niedostępne) – bez stylów inline (CSP). */
export default function AppError({ retry }: { retry: () => void }) {
  const t = useTranslations("appError");
  return (
    <div className="mx-auto flex max-w-lg flex-col items-start gap-4">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p className="text-ink-muted">{t("text")}</p>
      <button
        type="button"
        onClick={retry}
        className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink"
      >
        {t("retry")}
      </button>
    </div>
  );
}
