"use client";

import { useTranslations } from "next-intl";
import {
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

/**
 * Pola formularzy z dostępnością wbudowaną: etykieta powiązana z polem, `aria-invalid`,
 * komunikat błędu i podpowiedź przez `aria-describedby` (czytnik ekranu je odczyta).
 */
interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "name"> {
  name: string;
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  optional?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Dodatkowy element obok pola (np. przycisk „pokaż hasło”). */
  addon?: ReactNode;
}

export function TextField({
  name,
  label,
  error,
  hint,
  optional,
  inputRef,
  addon,
  className,
  ...input
}: FieldProps) {
  const t = useTranslations("form");
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-bold">
        {label}
        {optional ? <span className="font-normal text-ink-muted"> ({t("optional")})</span> : null}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          name={name}
          ref={inputRef}
          aria-invalid={error ? true : undefined}
          aria-describedby={[errorId, hintId].filter(Boolean).join(" ") || undefined}
          className={`w-full rounded-card border bg-surface px-3 py-2 ${error ? "border-warn" : "border-line"} ${className ?? ""}`}
          {...input}
        />
        {addon}
      </div>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm font-bold text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Pole hasła z przyciskiem „pokaż hasło” (łatwiej wpisać długie hasło bez pomyłek). */
export function PasswordField(props: Omit<FieldProps, "type" | "addon">) {
  const t = useTranslations("form");
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      addon={
        <button
          type="button"
          className="shrink-0 rounded-card border border-line px-3 text-sm"
          aria-pressed={visible}
          onClick={() => {
            setVisible((v) => !v);
          }}
        >
          {visible ? t("hidePassword") : t("showPassword")}
        </button>
      }
    />
  );
}

interface TextareaProps {
  name: string;
  label: string;
  error?: string | undefined;
  optional?: boolean;
  rows?: number;
  defaultValue?: string | undefined;
}

export function TextareaField({
  name,
  label,
  error,
  optional,
  rows = 3,
  defaultValue,
}: TextareaProps) {
  const t = useTranslations("form");
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-bold">
        {label}
        {optional ? <span className="font-normal text-ink-muted"> ({t("optional")})</span> : null}
      </label>
      <textarea
        id={id}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        className={`w-full rounded-card border bg-surface px-3 py-2 ${error ? "border-warn" : "border-line"}`}
      />
      {error ? (
        <p id={errorId} className="text-sm font-bold text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface TextListFieldLabels {
  legend: string;
  itemLabel: string;
  addLabel: string;
  removeLabel: string;
  emptyLabel: string;
}

/**
 * Edytor listy tekstowej o zmiennej długości (dodaj/usuń/edytuj pozycję), kolejność ma
 * znaczenie. Używany dla checklisty usług i kwalifikacji/języków pracownika – te same zasady
 * błędów co zod: błąd całej tablicy pod kluczem `fieldKey`, błąd pozycji pod `fieldKey.index`.
 */
export function TextListField({
  fieldKey,
  items,
  onChange,
  labels,
  errors,
}: {
  fieldKey: string;
  items: string[];
  onChange: (items: string[]) => void;
  labels: TextListFieldLabels;
  errors: Record<string, string>;
}) {
  function updateItem(index: number, value: string) {
    onChange(items.map((item, i) => (i === index ? value : item)));
  }
  function removeItem(index: number) {
    onChange(items.filter((_, i) => i !== index));
  }
  function addItem() {
    onChange([...items, ""]);
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="font-bold">{labels.legend}</legend>
      {items.length === 0 ? (
        <p className="text-ink-muted">{labels.emptyLabel}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item, index) => {
            const itemError = errors[`${fieldKey}.${String(index)}`];
            const id = `${fieldKey}-${String(index)}`;
            return (
              <li key={index} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={id}>
                    {labels.itemLabel} {index + 1}
                  </label>
                  <input
                    id={id}
                    value={item}
                    aria-invalid={itemError ? true : undefined}
                    onChange={(e) => {
                      updateItem(index, e.target.value);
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
                    {labels.removeLabel}
                  </button>
                </div>
                {itemError ? <p className="text-sm font-bold text-warn">{itemError}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
      {errors[fieldKey] ? <p className="text-sm font-bold text-warn">{errors[fieldKey]}</p> : null}
      <button
        type="button"
        onClick={addItem}
        className="self-start rounded-card border border-line px-4 py-2 text-sm"
      >
        {labels.addLabel}
      </button>
    </fieldset>
  );
}

/** Ogólny komunikat formularza – ogłaszany przez czytniki ekranu (role="alert"). */
export function FormAlert({
  children,
  tone = "error",
}: {
  children: ReactNode;
  tone?: "error" | "info";
}) {
  if (!children) return null;
  const style =
    tone === "error"
      ? "border-warn bg-warn-soft text-warn"
      : "border-accent bg-accent-soft text-accent";
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      data-testid="form-alert"
      className={`rounded-card border p-3 ${style}`}
    >
      {children}
    </div>
  );
}

export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  const t = useTranslations("form");
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      className="rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink disabled:opacity-70"
    >
      {pending ? t("sending") : children}
    </button>
  );
}

/**
 * Po nieudanym wysłaniu kursor trafia do pierwszego błędnego pola – osoba korzystająca
 * z klawiatury lub czytnika ekranu od razu wie, co poprawić.
 */
export function useFocusFirstError(
  fields: Record<string, string>,
  formRef: RefObject<HTMLFormElement | null>,
) {
  const last = useRef<Record<string, string>>({});
  useEffect(() => {
    if (fields === last.current) return;
    last.current = fields;
    const first = Object.keys(fields)[0];
    if (!first) return;
    const el = formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`);
    el?.focus();
  }, [fields, formRef]);
}
