"use client";

import { forgotPasswordSchema } from "@cleanflow/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, SubmitButton, TextField, useFocusFirstError } from "@/components/form";
import { apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";

/** Zawsze ten sam komunikat po wysłaniu – strona nie zdradza, czy konto istnieje. */
export function ForgotForm() {
  const t = useTranslations("auth.forgot");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function onSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const v = validate(forgotPasswordSchema, { email: new FormData(e.currentTarget).get("email") });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost("/auth/password/forgot", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      setErrors(NO_ERRORS);
      setSent(true);
    } finally {
      setPending(false);
    }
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
      {sent ? (
        <FormAlert tone="info">{t("sent")}</FormAlert>
      ) : (
        <>
          <p className="text-ink-muted">{t("intro")}</p>
          <FormAlert>{errors.general}</FormAlert>
          <TextField
            name="email"
            type="email"
            label={t("email")}
            autoComplete="email"
            inputMode="email"
            required
            error={errors.fields.email}
          />
          <SubmitButton pending={pending}>{t("submit")}</SubmitButton>
        </>
      )}
      <Link href="/logowanie" className="text-sm text-accent underline">
        {t("back")}
      </Link>
    </form>
  );
}
