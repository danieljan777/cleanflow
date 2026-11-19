"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { TextField, TextListField } from "@/components/form";
import { SERVICE_UNITS } from "@cleanflow/shared";

export { groszeToZloty, parseOptionalInt, zlotyToGrosze } from "@/lib/money";

export interface ServiceFieldDefaults {
  name?: string;
  basePriceZl?: string;
  normMinutes?: string;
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
      <TextListField
        fieldKey="defaultChecklist"
        items={checklist}
        onChange={onChecklistChange}
        errors={errors}
        labels={{
          legend: t("checklist"),
          itemLabel: t("checklistItem"),
          addLabel: t("checklistAdd"),
          removeLabel: t("checklistRemove"),
          emptyLabel: t("checklistEmpty"),
        }}
      />
    </>
  );
}
