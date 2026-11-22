"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { apiPost } from "@/lib/api-client";

interface Tenant {
  id: string;
  name: string;
}

/** Pasek sesji: kto jest zalogowany, w której firmie, zmiana firmy, wylogowanie. */
export function SessionBar({
  user,
  tenant,
  tenants,
}: {
  user: { fullName: string };
  tenant: Tenant;
  tenants: Tenant[];
}) {
  const t = useTranslations("session");
  const router = useRouter();
  const selectId = useId();
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    await apiPost("/auth/logout");
    // replace: „wstecz” w przeglądarce nie wraca do strony po zalogowaniu.
    router.replace("/logowanie");
    router.refresh();
  }

  async function switchTenant(tenantId: string) {
    setPending(true);
    try {
      await apiPost("/auth/switch-tenant", { tenantId });
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line bg-surface px-4 py-2 text-sm md:px-8 print:hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-bold" data-testid="session-user">
          {user.fullName}
        </span>
        {tenants.length > 1 ? (
          <span className="flex items-center gap-2">
            <label htmlFor={selectId}>{t("tenant")}</label>
            <select
              id={selectId}
              value={tenant.id}
              disabled={pending}
              onChange={(e) => {
                void switchTenant(e.currentTarget.value);
              }}
              className="rounded-card border border-line bg-surface px-2 py-1"
            >
              {tenants.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </span>
        ) : (
          <span data-testid="session-tenant" className="text-ink-muted">
            {tenant.name}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Link
          href="/konto/bezpieczenstwo"
          className="rounded-card px-3 py-1 text-accent hover:bg-accent-soft"
        >
          {t("security")}
        </Link>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            void logout();
          }}
          className="rounded-card border border-line px-3 py-1 hover:bg-bg"
        >
          {t("logout")}
        </button>
      </div>
    </div>
  );
}
