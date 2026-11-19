"use client";

import { EMPLOYMENT_TYPES, RATE_TYPES } from "@cleanflow/shared";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { TextareaField, TextField, TextListField } from "@/components/form";

export interface EmployeeFieldDefaults {
  fullName?: string;
  rateZl?: string;
  phone?: string;
  email?: string;
  notes?: string;
}

function EmploymentTypeSelect({
  defaultValue,
  error,
}: {
  defaultValue?: (typeof EMPLOYMENT_TYPES)[number] | undefined;
  error?: string | undefined;
}) {
  const t = useTranslations("employees.form");
  const tt = useTranslations("employees.employmentType");
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-bold">
        {t("employmentType")}
      </label>
      <select
        id={id}
        name="employmentType"
        defaultValue={defaultValue ?? "zlecenie"}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        className={`w-full max-w-xs rounded-card border bg-surface px-3 py-2 ${error ? "border-warn" : "border-line"}`}
      >
        {EMPLOYMENT_TYPES.map((v) => (
          <option key={v} value={v}>
            {tt(v)}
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

export function EmployeeFields({
  rateType,
  onRateTypeChange,
  defaultEmploymentType,
  defaults,
  active,
  onActiveChange,
  qualifications,
  onQualificationsChange,
  languages,
  onLanguagesChange,
  errors,
}: {
  rateType: "hourly" | "piece";
  onRateTypeChange: (v: "hourly" | "piece") => void;
  defaultEmploymentType?: (typeof EMPLOYMENT_TYPES)[number];
  defaults?: EmployeeFieldDefaults;
  active: boolean;
  onActiveChange: (v: boolean) => void;
  qualifications: string[];
  onQualificationsChange: (items: string[]) => void;
  languages: string[];
  onLanguagesChange: (items: string[]) => void;
  errors: Record<string, string>;
}) {
  const t = useTranslations("employees.form");
  const tr = useTranslations("employees.rateType");

  return (
    <>
      <TextField
        name="fullName"
        label={t("fullName")}
        required
        defaultValue={defaults?.fullName}
        error={errors.fullName}
      />
      <EmploymentTypeSelect defaultValue={defaultEmploymentType} error={errors.employmentType} />

      <fieldset className="flex flex-col gap-2">
        <legend className="font-bold">{t("rateType")}</legend>
        <div className="flex gap-4">
          {(RATE_TYPES as readonly ("hourly" | "piece")[]).map((v) => (
            <label key={v} className="flex items-center gap-2">
              <input
                type="radio"
                name="rateType"
                value={v}
                checked={rateType === v}
                onChange={() => {
                  onRateTypeChange(v);
                }}
              />
              {tr(v)}
            </label>
          ))}
        </div>
      </fieldset>
      <TextField
        name="rate"
        type="number"
        step="0.01"
        min="0"
        inputMode="decimal"
        label={rateType === "hourly" ? t("rateHourly") : t("ratePiece")}
        required
        defaultValue={defaults?.rateZl}
        error={errors.rateCents}
      />

      <TextListField
        fieldKey="qualifications"
        items={qualifications}
        onChange={onQualificationsChange}
        errors={errors}
        labels={{
          legend: t("qualifications"),
          itemLabel: t("qualificationItem"),
          addLabel: t("qualificationsAdd"),
          removeLabel: t("listRemove"),
          emptyLabel: t("qualificationsEmpty"),
        }}
      />
      <TextListField
        fieldKey="languages"
        items={languages}
        onChange={onLanguagesChange}
        errors={errors}
        labels={{
          legend: t("languages"),
          itemLabel: t("languageItem"),
          addLabel: t("languagesAdd"),
          removeLabel: t("listRemove"),
          emptyLabel: t("languagesEmpty"),
        }}
      />

      <TextField
        name="phone"
        label={t("phone")}
        optional
        defaultValue={defaults?.phone}
        error={errors.phone}
      />
      <TextField
        name="email"
        type="email"
        label={t("email")}
        optional
        defaultValue={defaults?.email}
        error={errors.email}
      />
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => {
            onActiveChange(e.target.checked);
          }}
        />
        {t("active")}
      </label>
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
