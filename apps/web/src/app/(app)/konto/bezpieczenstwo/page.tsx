import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/session";
import { PasswordSection, SessionsSection } from "./account-sections";
import { MfaSection } from "./mfa-section";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("security");
  return { title: t("title") };
}

export default async function SecurityPage() {
  const t = await getTranslations("security");
  const { user, mfa } = await requireSession();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10">
      <header className="flex flex-col gap-2 print:hidden">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-ink-muted">{t("intro")}</p>
      </header>
      <MfaSection
        email={user.email}
        enabled={mfa.enabled}
        required={mfa.required}
        recoveryCodesLeft={mfa.recoveryCodesLeft}
      />
      <PasswordSection />
      <SessionsSection />
    </div>
  );
}
