import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { requireSession } from "@/lib/session";

/** Część aplikacji po zalogowaniu: sesja sprawdzana w API przy każdym wejściu na stronę. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  return (
    <AppShell
      user={{ fullName: session.user.fullName }}
      tenant={session.tenant}
      tenants={session.tenants}
    >
      {children}
    </AppShell>
  );
}
