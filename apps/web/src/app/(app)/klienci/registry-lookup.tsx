"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useState } from "react";
import { formatDateInSentence } from "@/lib/format";
import { registryAddresses, useRegistryLookup } from "./use-registry-lookup";

/**
 * „Uzupełnij z rejestru” (Etap 2, krok 9b): pobiera dane firmy po NIP z rejestru podatników VAT
 * (`GET /api/registry/nip/:nip`, patrz apps/api/src/registry). Pola formularza klienta są
 * niekontrolowane, więc NIP czytamy z jego `<input>`, a nazwę ustawiamy bezpośrednio w DOM –
 * zapis formularza i tak czyta wartości z DOM. Komponent jest montowany z `key` zmienianym przy
 * każdej edycji NIP-u: reset stanu usuwa panel ze starymi danymi, a `useRegistryLookup` odrzuca
 * spóźnioną odpowiedź.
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
  const { pending, error, result, lookup } = useRegistryLookup();
  const [nameFilled, setNameFilled] = useState(false);

  async function run() {
    setNameFilled(false);
    const data = await lookup(nipRef.current?.value ?? "");
    if (!data) return;
    const name = nameRef.current;
    if (name?.value.trim() === "") {
      name.value = data.name;
      setNameFilled(true);
    }
  }

  function applyRegistryName() {
    if (!result || !nameRef.current) return;
    nameRef.current.value = result.name;
    setNameFilled(true);
  }

  // Oba adresy z rejestru; gdy są takie same (częste), pokazujemy jeden.
  const addresses = result ? registryAddresses(result) : [];
  const statusKey = result?.statusVat ?? "unknown";

  return (
    <div className="flex flex-col gap-2">
      <div>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            void run();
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
