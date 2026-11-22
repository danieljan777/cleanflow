"use client";

import { JOB_STATUSES } from "@cleanflow/shared";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { TextareaField, TextField } from "@/components/form";

export interface JobClientOption {
  id: string;
  name: string;
}
export interface JobEmployeeOption {
  id: string;
  fullName: string;
  active: boolean;
}
export interface JobServiceOption {
  id: string;
  name: string;
  basePriceCents: number;
  normMinutes: number | null;
  defaultChecklist: string[];
}

export interface JobChecklistItem {
  label: string;
  done: boolean;
}

/** Konwersja ISO ↔ wartość `<input type="datetime-local">` w lokalnej strefie przeglądarki. */
export function isoToDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function datetimeLocalToIso(value: FormDataEntryValue | null): string | undefined {
  const s = typeof value === "string" ? value.trim() : "";
  if (s === "") return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "invalid" : d.toISOString();
}

function Select({
  id,
  name,
  label,
  value,
  onChange,
  error,
  children,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-bold">
        {label}
      </label>
      <select
        id={id}
        name={name}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        className={`w-full max-w-md rounded-card border bg-surface px-3 py-2 ${error ? "border-warn" : "border-line"}`}
      >
        {children}
      </select>
      {error ? (
        <p id={errorId} className="text-sm font-bold text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function JobFields({
  clients,
  employees,
  services,
  clientId,
  onClientIdChange,
  employeeId,
  onEmployeeIdChange,
  serviceId,
  onServiceIdChange,
  onApplyService,
  status,
  onStatusChange,
  defaultScheduledAt,
  defaultDurationMin,
  defaultPriceZl,
  defaultNotes,
  checklist,
  onChecklistChange,
  errors,
}: {
  clients: JobClientOption[];
  employees: JobEmployeeOption[];
  services: JobServiceOption[];
  clientId: string;
  onClientIdChange: (v: string) => void;
  employeeId: string;
  onEmployeeIdChange: (v: string) => void;
  serviceId: string;
  onServiceIdChange: (v: string) => void;
  onApplyService: (service: JobServiceOption) => void;
  status: string;
  onStatusChange: (v: string) => void;
  defaultScheduledAt?: string;
  defaultDurationMin?: string;
  defaultPriceZl?: string;
  defaultNotes?: string;
  checklist: JobChecklistItem[];
  onChecklistChange: (items: JobChecklistItem[]) => void;
  errors: Record<string, string>;
}) {
  const t = useTranslations("jobs.form");
  const ts = useTranslations("jobs.status");
  const id = useId();
  const selectedService = services.find((s) => s.id === serviceId);

  function updateItem(index: number, patch: Partial<JobChecklistItem>) {
    onChecklistChange(checklist.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }
  function removeItem(index: number) {
    onChecklistChange(checklist.filter((_, i) => i !== index));
  }
  function addItem() {
    onChecklistChange([...checklist, { label: "", done: false }]);
  }

  return (
    <>
      <Select
        id={`${id}-client`}
        name="clientId"
        label={t("client")}
        value={clientId}
        onChange={onClientIdChange}
        error={errors.clientId}
      >
        <option value="">{t("clientPlaceholder")}</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>

      <Select
        id={`${id}-employee`}
        name="employeeId"
        label={t("employee")}
        value={employeeId}
        onChange={onEmployeeIdChange}
        error={errors.employeeId}
      >
        <option value="">{t("employeeNone")}</option>
        {employees
          .filter((e) => e.active)
          .map((e) => (
            <option key={e.id} value={e.id}>
              {e.fullName}
            </option>
          ))}
      </Select>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <Select
            id={`${id}-service`}
            name="serviceId"
            label={t("service")}
            value={serviceId}
            onChange={onServiceIdChange}
            error={errors.serviceId}
          >
            <option value="">{t("serviceNone")}</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <button
          type="button"
          disabled={!selectedService}
          onClick={() => {
            if (selectedService) onApplyService(selectedService);
          }}
          className="rounded-card border border-line px-4 py-2 text-sm disabled:opacity-50"
        >
          {t("applyService")}
        </button>
      </div>

      <Select
        id={`${id}-status`}
        name="status"
        label={t("status")}
        value={status}
        onChange={onStatusChange}
        error={errors.status}
      >
        {JOB_STATUSES.map((s) => (
          <option key={s} value={s}>
            {ts(s)}
          </option>
        ))}
      </Select>

      <TextField
        name="scheduledAt"
        type="datetime-local"
        label={t("scheduledAt")}
        optional
        defaultValue={defaultScheduledAt}
        error={errors.scheduledAt}
      />
      {/* `key`: pole niekontrolowane po ręcznej edycji ignoruje zmianę defaultValue – bez klucza
          „Zastosuj z usługi” nie nadpisałoby wpisanej wcześniej wartości. */}
      <TextField
        key={`duration-${defaultDurationMin ?? ""}`}
        name="duration"
        type="number"
        step="1"
        min="1"
        max="1440"
        inputMode="numeric"
        label={t("duration")}
        optional
        defaultValue={defaultDurationMin}
        error={errors.durationMinutes}
      />
      <TextField
        name="price"
        type="number"
        step="0.01"
        min="0"
        inputMode="decimal"
        label={t("price")}
        required
        defaultValue={defaultPriceZl}
        error={errors.priceCents}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="font-bold">{t("checklist")}</legend>
        {checklist.length === 0 ? (
          <p className="text-ink-muted">{t("checklistEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {checklist.map((item, index) => {
              const itemError = errors[`checklist.${String(index)}.label`];
              const itemId = `${id}-checklist-${String(index)}`;
              return (
                <li key={index} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`${t("checklistDone")} ${String(index + 1)}`}
                      checked={item.done}
                      onChange={(e) => {
                        updateItem(index, { done: e.target.checked });
                      }}
                    />
                    <label className="sr-only" htmlFor={itemId}>
                      {t("checklistItem")} {index + 1}
                    </label>
                    <input
                      id={itemId}
                      value={item.label}
                      aria-invalid={itemError ? true : undefined}
                      onChange={(e) => {
                        updateItem(index, { label: e.target.value });
                      }}
                      className={`w-full max-w-md rounded-card border bg-surface px-3 py-2 ${itemError ? "border-warn" : "border-line"}`}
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
                  {itemError ? <p className="text-sm font-bold text-warn">{itemError}</p> : null}
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          onClick={addItem}
          className="self-start rounded-card border border-line px-4 py-2 text-sm"
        >
          {t("checklistAdd")}
        </button>
      </fieldset>

      <TextareaField
        name="notes"
        label={t("notes")}
        optional
        defaultValue={defaultNotes}
        error={errors.notes}
      />
    </>
  );
}
