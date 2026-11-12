import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDateInSentence } from "@/lib/format";
import type { MfaReminder } from "@/lib/mfa-reminder";

/** Baner „zostało X dni” dla właściciela bez 2FA; w ostatnich dniach – kolor ostrzegawczy. */
export async function MfaBanner({
  reminder,
}: {
  reminder: Extract<MfaReminder, { kind: "countdown" }>;
}) {
  const t = await getTranslations("mfaReminder");
  const tone = reminder.urgent
    ? "border-warn bg-warn-soft text-warn"
    : "border-accent bg-accent-soft text-accent";
  return (
    <aside
      aria-label={t("label")}
      data-testid="mfa-banner"
      data-urgent={reminder.urgent}
      className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 md:px-8 print:hidden ${tone}`}
    >
      <p className="min-w-64 flex-1 font-bold">
        {t("countdown", { date: formatDateInSentence(reminder.deadline), days: reminder.daysLeft })}
      </p>
      <Link
        href="/konto/bezpieczenstwo"
        className="shrink-0 rounded-card bg-surface px-3 py-1.5 font-bold text-ink underline"
      >
        {t("action")}
      </Link>
    </aside>
  );
}
