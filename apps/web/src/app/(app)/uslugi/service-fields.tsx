"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { TextField } from "@/components/form";
import { SERVICE_UNITS } from "@cleanflow/shared";

export interface ServiceFieldDefaults {
  name?: string;
  basePriceZl?: string;
  normMinutes?: string;
}

/** Cena w formularzu jest w ZŁOTYCH (łatwiej wpisać „15,50” niż „1550”); API dostaje grosze. */
export function zlotyToGrosze(input: FormDataEntryValue | null): number | undefined {
  const s = typeof input === "string" ? input.trim() : "";
  if (s === "") return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return Number.NaN; // zod i tak odrzuci jako base_price_invalid
  return Math.round(n * 100);
}

export function groszeToZloty(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Puste pole = brak normy (undefined); niepoprawna wartość przechodzi do zod jako NaN → błąd. */
export function parseOptionalInt(input: FormDataEntryValue | null): number | undefined {
  const s = typeof input === "string" ? input.trim() : "";
  if (s === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.trunc(n) : Number.NaN;
}

function UnitSelect({
  defaultValue,
  error,
}: {
  defaultValue?: (typeof SERVICE_UNITS)[number] | undefined;
  error?: string | undefined;
}) {
  const t = useTranslations("services.form");
  const tu = useTranslations("services.unit");
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-bold">
        {t("unit")}
      </label>
      <select
        id={id}
        name="unit"
        defaultValue={defaultValue ?? "godzina"}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        className={`w-full max-w-xs rounded-card border bg-surface px-3 py-2 ${error ? "border-warn" : "border-line"}`}
      >
        {SERVICE_UNITS.map((u) => (
          <option key={u} value={u}>
            {tu(u)}
          </option>
        ))}
      </select>
      {error ? (
        <p id={errorId} className="text-sm font-bold text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ServiceFields({
  defaultUnit,
  defaults,
  checklist,
  onChecklistChange,
  errors,
}: {
  defaultUnit?: (typeof SERVICE_UNITS)[number];
  defaults?: ServiceFieldDefaults;
  checklist: string[];
  onChecklistChange: (items: string[]) => void;
  errors: Record<string, string>;
}) {
  const t = useTranslations("services.form");

  function updateItem(index: number, value: string) {
    onChecklistChange(checklist.map((item, i) => (i === index ? value : item)));
  }
  function removeItem(index: number) {
    onChecklistChange(checklist.filter((_, i) => i !== index));
  }
  function addItem() {
    onChecklistChange([...checklist, ""]);
  }

  return (
    <>
      <TextField
        name="name"
        label={t("name")}
        required
        defaultValue={defaults?.name}
        error={errors.name}
      />
      <UnitSelect defaultValue={defaultUnit} error={errors.unit} />
      <TextField
        name="basePrice"
        type="number"
        step="0.01"
        min="0"
        inputMode="decimal"
        label={t("basePrice")}
        required
        defaultValue={defaults?.basePriceZl}
        error={errors.basePriceCents}
      />
      <TextField
        name="normMinutes"
        type="number"
        step="1"
        min="1"
        inputMode="numeric"
        label={t("normMinutes")}
        optional
        defaultValue={defaults?.normMinutes}
        error={errors.normMinutes}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="font-bold">{t("checklist")}</legend>
        {checklist.length === 0 ? (
          <p className="text-ink-muted">{t("checklistEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {checklist.map((item, index) => (
              <li key={index} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`checklist-${String(index)}`}>
                    {t("checklistItem")} {index + 1}
                  </label>
                  <input
                    id={`checklist-${String(index)}`}
                    value={item}
                    aria-invalid={errors[`defaultChecklist.${String(index)}`] ? true : undefined}
                    onChange={(e) => {
                      updateItem(index, e.target.value);
                    }}
                    className={`w-full max-w-md rounded-card border bg-surface px-3 py-2 ${errors[`defaultChecklist.${String(index)}`] ? "border-warn" : "border-line"}`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      removeItem(index);
                    }}
                    className="rounded-card border border-line px-3 py-2 text-sm"
                  >
                    {t("checklistRemove")}
                  </button>
                </div>
                {errors[`defaultChecklist.${String(index)}`] ? (
                  <p className="text-sm font-bold text-warn">
                    {errors[`defaultChecklist.${String(index)}`]}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {errors.defaultChecklist ? (
          <p className="text-sm font-bold text-warn">{errors.defaultChecklist}</p>
        ) : null}
        <button
          type="button"
          onClick={addItem}
          className="self-start rounded-card border border-line px-4 py-2 text-sm"
        >
          {t("checklistAdd")}
        </button>
      </fieldset>
    </>
  );
}
