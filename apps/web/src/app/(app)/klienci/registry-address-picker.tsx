"use client";

import { useTranslations } from "next-intl";
import { type RefObject, useState } from "react";
import { registryAddresses, useRegistryLookup } from "./use-registry-lookup";

/**
 * „Pobierz adres z rejestru” w formularzu obiektu klienta (Etap 2, krok 9c). Używa NIP-u ZAPISANEGO
 * przy kliencie (nie tego, który ktoś właśnie wpisuje w formularzu edycji klienta). Adres rejestrowy
 * nie musi być miejscem wykonania usługi, więc nic nie zapisujemy sami: wypełniamy pole adresu, a
 * zapis zatwierdza użytkownik zwykłym „Zapisz obiekt”.
 *
 * Nic nie nadpisujemy po cichu. Gdy rejestr podaje jeden adres, a pole adresu jest puste – wstawiamy
 * go; w pozostałych przypadkach (dwa różne adresy albo pole już wypełnione) użytkownik wybiera sam.
 * Nazwę obiektu ustawiamy na „Siedziba” tylko wtedy, gdy jest pusta.
 */
export function RegistryAddressPicker({
  nip,
  addressRef,
  labelRef,
}: {
  nip: string;
  addressRef: RefObject<HTMLInputElement | null>;
  labelRef: RefObject<HTMLInputElement | null>;
}) {
  const t = useTranslations("clients.registry");
  const { pending, error, result, lookup } = useRegistryLookup();
  const [choices, setChoices] = useState<string[]>([]);
  const [filled, setFilled] = useState(false);

  function fill(address: string) {
    if (addressRef.current) addressRef.current.value = address;
    if (labelRef.current?.value.trim() === "") labelRef.current.value = t("defaultSiteLabel");
    setChoices([]);
    setFilled(true);
  }

  async function run() {
    setChoices([]);
    setFilled(false);
    const data = await lookup(nip);
    if (!data) return;
    const addresses = registryAddresses(data);
    const [only] = addresses;
    if (addresses.length === 1 && only !== undefined && addressRef.current?.value.trim() === "") {
      fill(only);
      return;
    }
    setChoices(addresses);
  }

  const noAddress = result !== null && registryAddresses(result).length === 0;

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
          {pending ? t("pending") : t("addressButton")}
        </button>
      </div>

      {error ? (
        <p role="alert" data-testid="registry-error" className="text-sm font-bold text-warn">
          {error}
        </p>
      ) : null}

      {result ? (
        <div role="status" data-testid="registry-address" className="flex flex-col gap-2 text-sm">
          {noAddress ? <p>{t("noAddress")}</p> : null}
          {choices.map((address) => (
            <button
              key={address}
              type="button"
              onClick={() => {
                fill(address);
              }}
              className="self-start rounded-card border border-line px-3 py-2 text-left"
            >
              {t("addressUse", { address })}
            </button>
          ))}
          {filled ? <p className="text-ink-muted">{t("addressFilled")}</p> : null}
          <p className="text-ink-muted">{t("addressHint")}</p>
        </div>
      ) : null}
    </div>
  );
}
