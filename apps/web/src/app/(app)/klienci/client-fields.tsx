"use client";

import { useTranslations } from "next-intl";
import { TextareaField, TextField } from "@/components/form";

export interface ClientFieldValues {
  name?: string;
  nip?: string;
  email?: string;
  phone?: string;
  notes?: string;
}

/**
 * Pola wspólne dla formularza nowego i edytowanego klienta. NIP pokazuje się tylko dla
 * firmy – przełączenie typu z powrotem na osobę prywatną czyści pole (API i tak by
 * odrzuciło kombinację, ale lepiej nie dać wpisać czegoś, co i tak zniknie).
 */
export function ClientFields({
  kind,
  onKindChange,
  defaults,
  errors,
}: {
  kind: "individual" | "company";
  onKindChange: (kind: "individual" | "company") => void;
  defaults?: ClientFieldValues;
  errors: Record<string, string>;
}) {
  const t = useTranslations("clients.form");
  const tk = useTranslations("clients.kind");

  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="font-bold">{t("kindLabel")}</legend>
        <div className="flex gap-4">
          {(["individual", "company"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input
                type="radio"
                name="kind"
                value={k}
                checked={kind === k}
                onChange={() => {
                  onKindChange(k);
                }}
              />
              {tk(k)}
            </label>
          ))}
        </div>
      </fieldset>
      <TextField
        name="name"
        label={t("name")}
        required
        defaultValue={defaults?.name}
        error={errors.name}
      />
      {kind === "company" ? (
        <TextField
          name="nip"
          label={t("nip")}
          optional
          defaultValue={defaults?.nip}
          error={errors.nip}
        />
      ) : null}
      <TextField
        name="email"
        type="email"
        label={t("email")}
        optional
        defaultValue={defaults?.email}
        error={errors.email}
      />
      <TextField
        name="phone"
        label={t("phone")}
        optional
        defaultValue={defaults?.phone}
        error={errors.phone}
      />
      <TextareaField
        name="notes"
        label={t("notes")}
        optional
        defaultValue={defaults?.notes}
        error={errors.notes}
      />
    </>
  );
}
