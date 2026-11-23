"use client";

import { type CompanyLookup, isValidNip, normalizeNip } from "@cleanflow/shared";
import { useTranslations } from "next-intl";
import { type RefObject, useEffect, useRef, useState } from "react";
import { apiGet } from "@/lib/api-client";
import { useErrorMessages } from "@/lib/form";
import { formatDateInSentence } from "@/lib/format";

/**
 * „Uzupełnij z rejestru” (Etap 2, krok 9b): pobiera dane firmy po NIP z rejestru podatników VAT
 * (`GET /api/registry/nip/:nip`, patrz apps/api/src/registry). Pola formularza klienta są
 * niekontrolowane, więc NIP czytamy z jego `<input>`, a nazwę ustawiamy bezpośrednio w DOM –
 * zapis formularza i tak czyta wartości z DOM. Komponent jest montowany z `key` zmienianym przy
 * każdej edycji NIP-u: reset stanu usuwa panel ze starymi danymi i odrzuca spóźnioną odpowiedź.
 *
 * Nic nie nadpisujemy po cichu: nazwę uzupełniamy automatycznie tylko wtedy, gdy pole jest puste;
 * w innym razie użytkownik dostaje przycisk „Użyj nazwy z rejestru”. Przy każdym błędzie
 * (limit, awaria, brak firmy) formularz pozostaje w pełni użyteczny – dane można wpisać ręcznie.
 */
export function RegistryLookup({
  nipRef,
  nameRef,
}: {
  nipRef: RefObject<HTMLInputElement | null>;
  nameRef: RefObject<HTMLInputElement | null>;
}) {
  const t = useTranslations("clients.registry");
  const msg = useErrorMessages();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompanyLookup | null>(null);
  const [nameFilled, setNameFilled] = useState(false);
  // Po zmianie NIP-u komponent jest remontowany – spóźniona odpowiedź dla starego numeru nie może
  // już ani pokazać panelu, ani uzupełnić nazwy w formularzu.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function lookup() {
    if (pending) return;
    const raw = nipRef.current?.value.trim() ?? "";
    setResult(null);
    setNameFilled(false);
    if (raw === "") {
      setError(t("nipRequired"));
      return;
    }
    if (!isValidNip(raw)) {
      setError(msg.field("nip_invalid"));
      return;
    }
    setError(null);
    setPending(true);
    try {
      const res = await apiGet<CompanyLookup>(`/registry/nip/${normalizeNip(raw)}`);
      if (!mounted.current) return;
      if (!res.ok) {
        setError(msg.general(res.code, res.retryAfterS));
        return;
      }
      setResult(res.data);
      const name = nameRef.current;
      if (name?.value.trim() === "") {
        name.value = res.data.name;
        setNameFilled(true);
      }
    } finally {
      setPending(false);
    }
  }

  function applyRegistryName() {
    if (!result || !nameRef.current) return;
    nameRef.current.value = result.name;
    setNameFilled(true);
  }

  // Oba adresy z rejestru; gdy są takie same (częste), pokazujemy jeden.
  const addresses = result
    ? [...new Set([result.residenceAddress, result.workingAddress].filter((a) => a !== null))]
    : [];
  const statusKey = result?.statusVat ?? "unknown";

  return (
    <div className="flex flex-col gap-2">
      <div>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            void lookup();
          }}
          className="rounded-card border border-line px-4 py-2 text-sm disabled:opacity-50"
        >
          {pending ? t("pending") : t("button")}
        </button>
      </div>

      {error ? (
        <p role="alert" data-testid="registry-error" className="text-sm font-bold text-warn">
          {error}
        </p>
      ) : null}

      {result ? (
        <section
          role="status"
          aria-labelledby="registry-heading"
          data-testid="registry-panel"
          className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4"
        >
          <h3 id="registry-heading" className="font-bold">
            {t("heading")}
          </h3>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-ink-muted">{t("name")}</dt>
            <dd className="font-bold">{result.name}</dd>
            <dt className="text-ink-muted">{t("status")}</dt>
            <dd>{t(`statusValue.${statusKey}`)}</dd>
            {result.regon ? (
              <>
                <dt className="text-ink-muted">{t("regon")}</dt>
                <dd>{result.regon}</dd>
              </>
            ) : null}
            {result.krs ? (
              <>
                <dt className="text-ink-muted">{t("krs")}</dt>
                <dd>{result.krs}</dd>
              </>
            ) : null}
            {addresses.length > 0 ? (
              <>
                <dt className="text-ink-muted">{t("address")}</dt>
                <dd>
                  {addresses.map((a) => (
                    <span key={a} className="block">
                      {a}
                    </span>
                  ))}
                </dd>
              </>
            ) : null}
          </dl>
          {result.statusVat !== "Czynny" ? (
            <p className="text-sm font-bold text-warn">{t("statusWarning")}</p>
          ) : null}
          <p className="text-sm text-ink-muted">
            {t("fetchedAt", { date: formatDateInSentence(result.fetchedAt) })}
          </p>
          {nameFilled ? (
            <p className="text-sm text-ink-muted">{t("nameFilled")}</p>
          ) : (
            <div>
              <button
                type="button"
                onClick={applyRegistryName}
                className="rounded-card border border-line px-4 py-2 text-sm"
              >
                {t("useName")}
              </button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
