"use client";

import { fieldErrors as zodFieldErrors } from "@cleanflow/shared";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import type { z } from "zod";
import type { ApiResult } from "./api-client";

/**
 * Tłumaczenie kodów błędów (z API i ze wspólnych schematów) na polskie komunikaty.
 * Nieznany kod → ogólny komunikat, nigdy surowy kod na ekranie.
 */
export function useErrorMessages() {
  const t = useTranslations();

  const general = useCallback(
    (code: string, retryAfterS?: number | null): string => {
      if (code === "auth.too_many_attempts" && retryAfterS) {
        return t("errors.tooManyRetryIn", { minutes: Math.max(1, Math.ceil(retryAfterS / 60)) });
      }
      const path = `errors.${code}`;
      return t.has(path as never) ? t(path as never) : t("errors.unknown");
    },
    [t],
  );

  const field = useCallback(
    (code: string): string => {
      const path = `fieldErrors.${code}`;
      return t.has(path as never) ? t(path as never) : t("errors.unknown");
    },
    [t],
  );

  /** Kody pól → komunikaty (dla wszystkich pól naraz). */
  const fields = useCallback(
    (codes: Record<string, string>): Record<string, string> =>
      Object.fromEntries(Object.entries(codes).map(([k, v]) => [k, field(v)])),
    [field],
  );

  return { general, field, fields };
}

export interface FormErrors {
  general: string | null;
  fields: Record<string, string>;
  /** Kod błędu z API – gdy formularz musi zareagować inaczej niż komunikatem. */
  code?: string;
}
export const NO_ERRORS: FormErrors = { general: null, fields: {} };

/** Walidacja po stronie przeglądarki TYM SAMYM schematem, którego używa API. */
export function validate<S extends z.ZodType>(
  schema: S,
  data: unknown,
): { ok: true; data: z.output<S> } | { ok: false; codes: Record<string, string> } {
  const r = schema.safeParse(data);
  return r.success ? { ok: true, data: r.data } : { ok: false, codes: zodFieldErrors(r.error) };
}

/** Błąd z API → błędy formularza (ogólny komunikat + błędy pól, jeśli API je podało). */
export function apiErrorsToForm(
  result: Extract<ApiResult<unknown>, { ok: false }>,
  msg: ReturnType<typeof useErrorMessages>,
): FormErrors {
  return {
    code: result.code,
    general: msg.general(result.code, result.retryAfterS),
    fields: msg.fields(result.fields),
  };
}

/**
 * Formularze z hasłem zalogowanej osoby: `auth.invalid_credentials` dotyczy tylko pola hasła
 * (nikt tu nie wpisuje e-maila) – pokazujemy błąd przy polu zamiast ogólnego komunikatu.
 */
export function wrongPasswordAsField(
  result: Extract<ApiResult<unknown>, { ok: false }>,
  field: string,
  msg: ReturnType<typeof useErrorMessages>,
): FormErrors {
  if (result.code === "auth.invalid_credentials") {
    return {
      general: null,
      fields: { [field]: msg.field("password_incorrect") },
      code: result.code,
    };
  }
  return apiErrorsToForm(result, msg);
}
