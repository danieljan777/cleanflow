"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { MfaSetupWizard } from "@/components/mfa-setup-wizard";
import { apiPost } from "@/lib/api-client";

/**
 * Ekran blokady: termin na 2FA minął, a API odrzuca wszystko poza konfiguracją 2FA
 * (403 auth.mfa_setup_required). Zamiast strony pełnej błędów – jasna instrukcja i kreator.
 * Po włączeniu odświeżenie układu zdejmuje blokadę bez ponownego logowania.
 */
export function MfaBlockScreen({
  email,
  tenantName,
  deadlineText,
}: {
  email: string;
  tenantName: string;
  deadlineText: string;
}) {
  const t = useTranslations("mfaBlocked");
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    await apiPost("/auth/logout");
    router.replace("/logowanie");
    router.refresh();
  }

  return (
    <main
      id="tresc"
      data-testid="mfa-block-screen"
      className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-4 md:p-8"
    >
      <div className="flex items-center justify-between gap-3 print:hidden">
        <span className="text-xl font-bold text-accent">CleanFlow</span>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            void logout();
          }}
          className="rounded-card border border-line px-3 py-1.5"
        >
          {t("logout")}
        </button>
      </div>
      <h1 className="text-2xl font-bold print:hidden">{t("heading")}</h1>
      <p className="print:hidden">{t("text", { tenant: tenantName, date: deadlineText })}</p>
      <div className="rounded-card border border-line bg-surface p-6">
        <MfaSetupWizard
          email={email}
          onDone={() => {
            router.refresh();
          }}
        />
      </div>
    </main>
  );
}
