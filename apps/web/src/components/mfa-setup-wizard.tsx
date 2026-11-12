"use client";

import { mfaCodeSchema } from "@cleanflow/shared";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, SubmitButton, TextField, useFocusFirstError } from "@/components/form";
import { QrCode } from "@/components/qr-code";
import { CopyButton, RecoveryCodes } from "@/components/recovery-codes";
import { apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";

type Step =
  | { kind: "start" }
  | { kind: "setup"; otpauthUri: string; secret: string }
  | { kind: "codes"; codes: string[] };

/** Klucz w grupach po 4 znaki – łatwiej przepisać bez pomyłki. */
const groups = (s: string) => s.match(/.{1,4}/g)?.join(" ") ?? s;

/**
 * Kreator włączania 2FA: ① QR / klucz ręczny → ② kod z aplikacji → ③ kody zapasowe.
 * Używany na stronie „Bezpieczeństwo konta” i na ekranie blokady (8c-2).
 */
export function MfaSetupWizard({ email, onDone }: { email: string; onDone: () => void }) {
  const t = useTranslations("security.mfa");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState<Step>({ kind: "start" });
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function start() {
    setPending(true);
    setErrors(NO_ERRORS);
    try {
      const res = await apiPost<{ otpauthUri: string; secret: string }>("/auth/mfa/setup");
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      setStep({ kind: "setup", ...res.data });
    } finally {
      setPending(false);
    }
  }

  async function confirm(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const v = validate(mfaCodeSchema, { code: new FormData(e.currentTarget).get("code") });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost<{ recoveryCodes: string[] }>("/auth/mfa/enable", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      setErrors(NO_ERRORS);
      setStep({ kind: "codes", codes: res.data.recoveryCodes });
    } finally {
      setPending(false);
    }
  }

  if (step.kind === "codes") {
    return <RecoveryCodes codes={step.codes} email={email} onDone={onDone} />;
  }

  if (step.kind === "start") {
    return (
      <div className="flex flex-col gap-3">
        <FormAlert>{errors.general}</FormAlert>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            void start();
          }}
          className="self-start rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink disabled:opacity-70"
        >
          {t("enable")}
        </button>
      </div>
    );
  }

  const expired = errors.code === "auth.mfa_setup_expired";
  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        void confirm(e);
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <h3 className="text-lg font-bold">{t("step1")}</h3>
      <p>{t("scan")}</p>
      <QrCode value={step.otpauthUri} label={t("qrLabel")} />
      <div className="flex flex-col gap-2">
        <p className="text-sm text-ink-muted">{t("manual")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <code data-testid="mfa-secret" className="rounded-card bg-bg px-3 py-2 font-mono">
            {groups(step.secret)}
          </code>
          <CopyButton text={step.secret} label={t("copy")} />
        </div>
      </div>
      <h3 className="text-lg font-bold">{t("step2")}</h3>
      <FormAlert>{errors.general}</FormAlert>
      {expired ? (
        <button
          type="button"
          onClick={() => {
            void start();
          }}
          className="self-start rounded-card border border-line px-4 py-2"
        >
          {t("restart")}
        </button>
      ) : (
        <>
          <TextField
            name="code"
            label={t("code")}
            autoComplete="one-time-code"
            inputMode="numeric"
            required
            error={errors.fields.code}
            className="max-w-48 font-mono tracking-widest"
          />
          <div className="flex gap-2">
            <SubmitButton pending={pending}>{t("confirm")}</SubmitButton>
            <button
              type="button"
              onClick={() => {
                setErrors(NO_ERRORS);
                setStep({ kind: "start" });
              }}
              className="rounded-card border border-line px-4 py-2"
            >
              {t("cancel")}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
