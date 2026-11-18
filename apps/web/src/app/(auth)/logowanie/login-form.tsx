"use client";

import { DEMO_ACCOUNT, loginSchema, mfaCodeSchema } from "@cleanflow/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import {
  FormAlert,
  PasswordField,
  SubmitButton,
  TextField,
  useFocusFirstError,
} from "@/components/form";
import { apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";

/**
 * Logowanie w dwóch etapach na jednym ekranie: hasło → (gdy włączone 2FA) kod.
 * `next` – już zweryfikowana ścieżka powrotu (safeNext po stronie serwera).
 */
export function LoginForm({ next, notice }: { next: string; notice: string | null }) {
  const t = useTranslations("auth");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<"password" | "mfa">("password");
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  function done() {
    router.replace(next);
    router.refresh();
  }

  async function submitPassword(form: FormData) {
    const v = validate(loginSchema, { email: form.get("email"), password: form.get("password") });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    const res = await apiPost<{ mfaRequired?: true }>("/auth/login", v.data);
    if (!res.ok) {
      setErrors(apiErrorsToForm(res, msg));
      // Złe hasło: czyścimy pole i wracamy do niego – menedżer haseł / ponowne wpisanie.
      if (passwordRef.current) passwordRef.current.value = "";
      passwordRef.current?.focus();
      return;
    }
    setErrors(NO_ERRORS);
    if (res.data.mfaRequired) setStep("mfa");
    else done();
  }

  async function submitCode(form: FormData) {
    const v = validate(mfaCodeSchema, { code: form.get("code") });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    const res = await apiPost("/auth/mfa/verify", v.data);
    if (!res.ok) {
      setErrors(apiErrorsToForm(res, msg));
      // Wyzwanie wygasło lub wyczerpano próby – od nowa, hasłem.
      if (res.code === "auth.mfa_challenge_expired") setStep("password");
      return;
    }
    done();
  }

  async function onSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const form = new FormData(e.currentTarget);
      await (step === "password" ? submitPassword(form) : submitCode(form));
    } finally {
      setPending(false);
    }
  }

  async function tryDemo() {
    if (pending) return;
    setPending(true);
    try {
      const form = new FormData();
      form.set("email", DEMO_ACCOUNT.email);
      form.set("password", DEMO_ACCOUNT.password);
      await submitPassword(form);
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
      {step === "password" ? (
        <>
          <h1 className="text-xl font-bold">{t("login.heading")}</h1>
          {notice ? <FormAlert tone="info">{notice}</FormAlert> : null}
          <FormAlert>{errors.general}</FormAlert>
          <TextField
            name="email"
            type="email"
            label={t("login.email")}
            autoComplete="email"
            inputMode="email"
            required
            error={errors.fields.email}
          />
          <PasswordField
            name="password"
            label={t("login.password")}
            autoComplete="current-password"
            required
            inputRef={passwordRef}
            error={errors.fields.password}
          />
          <SubmitButton pending={pending}>{t("login.submit")}</SubmitButton>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              void tryDemo();
            }}
            className="rounded-card border border-line px-4 py-2.5 font-bold disabled:opacity-70"
          >
            {t("login.tryDemo")}
          </button>
          <div className="flex flex-col gap-1 text-sm">
            <Link href="/nie-pamietam-hasla" className="text-accent underline">
              {t("login.forgot")}
            </Link>
            <p>
              {t("login.noAccount")}{" "}
              <Link href="/rejestracja" className="text-accent underline">
                {t("login.register")}
              </Link>
            </p>
          </div>
        </>
      ) : (
        <>
          <h1 className="text-xl font-bold">{t("mfa.heading")}</h1>
          <p className="text-ink-muted">{t("mfa.intro")}</p>
          <FormAlert>{errors.general}</FormAlert>
          <TextField
            key="code"
            name="code"
            label={t("mfa.code")}
            autoComplete="one-time-code"
            inputMode="text"
            autoFocus
            required
            error={errors.fields.code}
            className="font-mono tracking-widest"
          />
          <SubmitButton pending={pending}>{t("mfa.submit")}</SubmitButton>
          <button
            type="button"
            className="text-left text-sm text-accent underline"
            onClick={() => {
              setErrors(NO_ERRORS);
              setStep("password");
            }}
          >
            {t("mfa.back")}
          </button>
        </>
      )}
    </form>
  );
}
