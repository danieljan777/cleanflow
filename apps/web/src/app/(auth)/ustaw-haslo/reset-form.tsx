"use client";

import { resetPasswordSchema } from "@cleanflow/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState, useSyncExternalStore } from "react";
import { FormAlert, PasswordField, SubmitButton, useFocusFirstError } from "@/components/form";
import { apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";

/**
 * Token z linku (`#token=…`) odczytujemy RAZ i natychmiast usuwamy z paska adresu i historii
 * (replaceState) – nie zostanie w historii przeglądarki, na zrzucie ekranu ani w zakładce.
 * Fragment (#) nigdy nie trafia do serwera ani do nagłówka Referer.
 */
let captured: string | null | undefined;
function captureToken(): string | null {
  if (captured === undefined) {
    const m = /(?:^|&)token=([A-Za-z0-9_-]{43})(?:&|$)/.exec(window.location.hash.slice(1));
    captured = m?.[1] ?? null;
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }
  return captured;
}
const noSubscribe = () => () => undefined;

export function ResetForm() {
  const t = useTranslations("auth.reset");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  // Serwer nie zna fragmentu adresu → „undefined” (jeszcze nie wiadomo) do czasu hydratacji.
  const token = useSyncExternalStore(noSubscribe, captureToken, () => undefined);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function onSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || !token) return;
    const v = validate(resetPasswordSchema, {
      token,
      password: new FormData(e.currentTarget).get("password"),
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost("/auth/password/reset", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      captured = undefined;
      router.replace("/logowanie?haslo=zmienione");
    } finally {
      setPending(false);
    }
  }

  if (token === undefined) return null;
  if (token === null) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-bold">{t("heading")}</h1>
        <FormAlert>{t("noToken")}</FormAlert>
        <Link href="/nie-pamietam-hasla" className="text-accent underline">
          {t("requestNew")}
        </Link>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        void onSubmit(e);
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <h1 className="text-xl font-bold">{t("heading")}</h1>
      <FormAlert>{errors.general}</FormAlert>
      <PasswordField
        name="password"
        label={t("password")}
        autoComplete="new-password"
        required
        error={errors.fields.password}
      />
      <SubmitButton pending={pending}>{t("submit")}</SubmitButton>
      {errors.general ? (
        <Link href="/nie-pamietam-hasla" className="text-sm text-accent underline">
          {t("requestNew")}
        </Link>
      ) : null}
    </form>
  );
}
