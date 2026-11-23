"use client";

import { type CompanyLookup, isValidNip, normalizeNip } from "@cleanflow/shared";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { apiGet } from "@/lib/api-client";
import { useErrorMessages } from "@/lib/form";

/** Różne, niepuste adresy z rejestru (gdy oba pola są takie same – jeden). */
export function registryAddresses(r: CompanyLookup): string[] {
  return [...new Set([r.residenceAddress, r.workingAddress].filter((a) => a !== null))];
}

/**
 * Wspólna logika „pobierz dane firmy z rejestru po NIP” (kroki 9b i 9c): walidacja NIP tym samym
 * schematem co API, zapytanie `GET /api/registry/nip/:nip`, tłumaczenie błędów i – ważne –
 * odrzucenie odpowiedzi, która przyszła po odmontowaniu komponentu (np. użytkownik zmienił NIP,
 * zanim rejestr odpowiedział): `lookup` zwraca wtedy `null`, więc wywołujący nie zmienia już
 * pól formularza danymi starego numeru. Zwraca dane tylko przy sukcesie; błąd trafia do `error`.
 */
export function useRegistryLookup() {
  const t = useTranslations("clients.registry");
  const msg = useErrorMessages();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompanyLookup | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function lookup(rawNip: string): Promise<CompanyLookup | null> {
    if (pending) return null;
    const raw = rawNip.trim();
    setResult(null);
    if (raw === "") {
      setError(t("nipRequired"));
      return null;
    }
    if (!isValidNip(raw)) {
      setError(msg.field("nip_invalid"));
      return null;
    }
    setError(null);
    setPending(true);
    try {
      const res = await apiGet<CompanyLookup>(`/registry/nip/${normalizeNip(raw)}`);
      if (!mounted.current) return null;
      if (!res.ok) {
        setError(msg.general(res.code, res.retryAfterS));
        return null;
      }
      setResult(res.data);
      return res.data;
    } finally {
      setPending(false);
    }
  }

  return { pending, error, result, lookup };
}
