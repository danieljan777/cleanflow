import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";

/** Część aplikacji z menu (po zalogowaniu – ochrona stron w kroku 8b). */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
