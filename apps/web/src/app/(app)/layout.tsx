import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { MfaBanner } from "@/components/mfa-banner";
import { MfaBlockScreen } from "@/components/mfa-block-screen";
import { formatDateInSentence } from "@/lib/format";
import { mfaReminder } from "@/lib/mfa-reminder";
import { requireSession } from "@/lib/session";

/**
 * Część aplikacji po zalogowaniu: sesja sprawdzana w API przy każdym wejściu na stronę.
 * Właściciel po terminie 2FA widzi na KAŻDEJ stronie tylko ekran blokady (API i tak
 * odrzuca resztę żądań); przed terminem – baner z liczbą dni.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const reminder = mfaReminder(session.mfa);

  if (reminder.kind === "blocked") {
    return (
      <MfaBlockScreen
        email={session.user.email}
        tenantName={session.tenant.name}
        deadlineText={session.mfa.deadline ? formatDateInSentence(session.mfa.deadline) : ""}
      />
    );
  }

  return (
    <AppShell
      user={{ fullName: session.user.fullName }}
      tenant={session.tenant}
      tenants={session.tenants}
      banner={reminder.kind === "countdown" ? <MfaBanner reminder={reminder} /> : null}
    >
      {children}
    </AppShell>
  );
}
