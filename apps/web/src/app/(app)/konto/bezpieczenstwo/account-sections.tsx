"use client";

import { changePasswordSchema } from "@cleanflow/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, PasswordField, SubmitButton, useFocusFirstError } from "@/components/form";
import { apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
  wrongPasswordAsField,
} from "@/lib/form";

/** Zmiana hasła: API wylogowuje inne urządzenia i odświeża ciasteczko bieżącej sesji. */
export function PasswordSection() {
  const t = useTranslations("security.password");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const v = validate(changePasswordSchema, {
      currentPassword: f.get("currentPassword"),
      newPassword: f.get("newPassword"),
    });
    setDone(false);
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost("/auth/password/change", v.data);
      if (!res.ok) {
        setErrors(wrongPasswordAsField(res, "currentPassword", msg));
        return;
      }
      setErrors(NO_ERRORS);
      form.reset();
      setDone(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="password-heading" className="flex flex-col gap-4 print:hidden">
      <h2 id="password-heading" className="text-xl font-bold">
        {t("heading")}
      </h2>
      <form
        ref={formRef}
        onSubmit={(e) => {
          void submit(e);
        }}
        noValidate
        className="flex max-w-md flex-col gap-4"
      >
        {done ? <FormAlert tone="info">{t("changed")}</FormAlert> : null}
        <FormAlert>{errors.general}</FormAlert>
        <PasswordField
          name="currentPassword"
          label={t("current")}
          autoComplete="current-password"
          required
          error={errors.fields.currentPassword}
        />
        <PasswordField
          name="newPassword"
          label={t("new")}
          autoComplete="new-password"
          required
          error={errors.fields.newPassword}
        />
        <SubmitButton pending={pending}>{t("submit")}</SubmitButton>
      </form>
    </section>
  );
}

/** Wylogowanie ze wszystkich urządzeń – z potwierdzeniem, bo dotyczy też tej przeglądarki. */
export function SessionsSection() {
  const t = useTranslations("security.sessions");
  const msg = useErrorMessages();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);

  async function logoutAll() {
    setPending(true);
    try {
      const res = await apiPost("/auth/logout-all");
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        setConfirming(false);
        return;
      }
      router.replace("/logowanie");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="sessions-heading" className="flex flex-col gap-4 print:hidden">
      <h2 id="sessions-heading" className="text-xl font-bold">
        {t("heading")}
      </h2>
      <p className="text-ink-muted">{t("intro")}</p>
      <FormAlert>{errors.general}</FormAlert>
      {confirming ? (
        <div role="group" aria-label={t("confirm")} className="flex flex-col gap-3">
          <p className="font-bold">{t("confirm")}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                void logoutAll();
              }}
              className="rounded-card bg-warn px-4 py-2 font-bold text-white disabled:opacity-70"
            >
              {t("confirmYes")}
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => {
                setConfirming(false);
              }}
              className="rounded-card border border-line px-4 py-2"
            >
              {t("confirmNo")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setErrors(NO_ERRORS);
            setConfirming(true);
          }}
          className="self-start rounded-card border border-line px-4 py-2"
        >
          {t("logoutAll")}
        </button>
      )}
    </section>
  );
}
