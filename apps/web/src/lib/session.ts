import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { apiServerFetch } from "./api-server";
import { loginUrl } from "./routes";

/** Dane sesji z GET /auth/me (kształt odpowiedzi API). */
export interface TenantSummary {
  id: string;
  name: string;
  role: string;
}
export interface SessionView {
  user: { id: string; email: string; fullName: string; locale: string };
  tenant: TenantSummary;
  tenants: TenantSummary[];
  mfa: {
    enabled: boolean;
    recoveryCodesLeft: number;
    required: boolean;
    deadline: string | null;
    blocked: boolean;
  };
}

/**
 * Sesja bieżącego użytkownika albo przekierowanie do logowania (z powrotem na tę stronę).
 * Tylko API wie, czy sesja jest ważna – samo ciasteczko mogło wygasnąć lub zostać unieważnione.
 */
export const requireSession = cache(async (): Promise<SessionView> => {
  const res = await apiServerFetch("/auth/me");
  if (res.status === 401) {
    const path = (await headers()).get("x-pathname") ?? "/";
    redirect(loginUrl(path));
  }
  if (!res.ok) throw new Error(`GET /auth/me: ${String(res.status)}`);
  return (await res.json()) as SessionView;
});

/**
 * Sesja bieżącego użytkownika albo `null` – BEZ przekierowania. Do stron publicznych (np.
 * strona główna), które pokazują co innego zalogowanym (pulpit) niż anonimowym (landing).
 */
export const getOptionalSession = cache(async (): Promise<SessionView | null> => {
  const res = await apiServerFetch("/auth/me");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`GET /auth/me: ${String(res.status)}`);
  return (await res.json()) as SessionView;
});
