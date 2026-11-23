"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { apiPost } from "@/lib/api-client";
import { useErrorMessages } from "@/lib/form";
import { formatDateInSentence } from "@/lib/format";
import type { ClientSite } from "./client-detail";

const ACCURACY = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });

/** Odnośnik do OpenStreetMap otwierany przez użytkownika – bez klucza, bez zapytań z naszego serwera. */
function mapHref(site: ClientSite): string {
  if (site.latitude !== null && site.longitude !== null) {
    const lat = site.latitude.toFixed(6);
    const lng = site.longitude.toFixed(6);
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
  }
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(site.address)}`;
}

/**
 * Lokalizacja obiektu (Etap 2, krok 10b): status, przycisk „Ustal lokalizację” (endpoint z 10a) i
 * link do mapy. Przycisk pojawia się tylko, gdy API ma geokodowanie włączone (`geocodingEnabled`);
 * zapisana już lokalizacja i link do mapy są widoczne niezależnie od flagi. Adres obiektu jest wysyłany
 * do usługi GUGiK WYŁĄCZNIE po kliknięciu, a informacja o tym stoi obok przycisku. Po zmianie adresu
 * API zeruje lokalizację, a formularz obiektu przekazuje odpowiedź API wyżej – status wraca do
 * „nieustalona” bez dodatkowej logiki tutaj.
 */
export function SiteLocation({
  clientId,
  site,
  geocodingEnabled,
  onUpdated,
}: {
  clientId: string;
  site: ClientSite;
  geocodingEnabled: boolean;
  onUpdated: (site: ClientSite) => void;
}) {
  const t = useTranslations("clients.sites.geocode");
  const msg = useErrorMessages();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const located = site.latitude !== null && site.longitude !== null;

  async function run() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await apiPost<ClientSite>(`/clients/${clientId}/sites/${site.id}/geocode`);
      if (!res.ok) {
        setError(msg.general(res.code, res.retryAfterS));
        return;
      }
      onUpdated(res.data);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-1 text-sm">
      {located || geocodingEnabled ? (
        <p role="status" data-testid="site-location-status" className="text-ink-muted">
          {located && site.geocodeAccuracy !== null && site.geocodedAt !== null
            ? t("statusDone", {
                accuracy: ACCURACY.format(site.geocodeAccuracy),
                date: formatDateInSentence(site.geocodedAt),
              })
            : t("statusNone")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {geocodingEnabled ? (
          <button
            type="button"
            disabled={pending}
            aria-label={`${located ? t("buttonAgain") : t("button")} – ${site.label}`}
            onClick={() => {
              void run();
            }}
            className="rounded-card border border-line px-3 py-1.5 text-sm disabled:opacity-50"
          >
            {pending ? t("pending") : located ? t("buttonAgain") : t("button")}
          </button>
        ) : null}
        <a
          href={mapHref(site)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent underline"
        >
          {located ? t("mapShow") : t("mapFind")}
          <span className="sr-only"> {t("newTab")}</span>
        </a>
      </div>

      {geocodingEnabled ? <p className="text-ink-muted">{t("privacy")}</p> : null}
      {error ? (
        <p role="alert" data-testid="site-location-error" className="font-bold text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}
