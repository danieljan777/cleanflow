"use client";

import { PASSWORD_MIN_LENGTH, registerSchema } from "@cleanflow/shared";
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

const graphemes = new Intl.Segmenter("pl", { granularity: "grapheme" });
const length = (s: string) => Array.from(graphemes.segment(s)).length;

export function RegisterForm() {
  const t = useTranslations();
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [passwordLength, setPasswordLength] = useState(0);
  useFocusFirstError(errors.fields, formRef);

  async function onSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(registerSchema, {
      companyName: f.get("companyName"),
      nip: f.get("nip"),
      fullName: f.get("fullName"),
      email: f.get("email"),
      password: f.get("password"),
      acceptTerms: f.get("acceptTerms") === "on",
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost("/auth/register", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      router.replace("/pulpit");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  const err = errors.fields;
  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        void onSubmit(e);
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <h1 className="text-xl font-bold">{t("auth.register.heading")}</h1>
      <p className="text-ink-muted">{t("auth.register.intro")}</p>
      <FormAlert>{errors.general}</FormAlert>
      <TextField
        name="companyName"
        label={t("auth.register.companyName")}
        autoComplete="organization"
        required
        error={err.companyName}
      />
      <TextField
        name="nip"
        label={t("auth.register.nip")}
        optional
        inputMode="numeric"
        hint={t("auth.register.nipHint")}
        error={err.nip}
      />
      <TextField
        name="fullName"
        label={t("auth.register.fullName")}
        autoComplete="name"
        required
        error={err.fullName}
      />
      <TextField
        name="email"
        type="email"
        label={t("auth.register.email")}
        autoComplete="email"
        inputMode="email"
        required
        error={err.email}
      />
      <PasswordField
        name="password"
        label={t("auth.register.password")}
        autoComplete="new-password"
        required
        hint={
          <>
            {t("auth.register.passwordHint")}{" "}
            <span aria-live="polite">
              {t("form.passwordCounter", { count: passwordLength, min: PASSWORD_MIN_LENGTH })}
            </span>
          </>
        }
        onChange={(e) => {
          setPasswordLength(length(e.currentTarget.value));
        }}
        error={err.password}
      />
      <div className="flex flex-col gap-1">
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            name="acceptTerms"
            required
            aria-invalid={err.acceptTerms ? true : undefined}
            aria-describedby={err.acceptTerms ? "acceptTerms-error" : undefined}
            className="mt-1 size-4 accent-accent"
          />
          <span>
            {t.rich("auth.register.acceptTerms", {
              terms: (chunks) => (
                <Link
                  href="/regulamin"
                  target="_blank"
                  rel="noopener"
                  className="text-accent underline"
                >
                  {chunks}
                </Link>
              ),
              privacy: (chunks) => (
                <Link
                  href="/polityka-prywatnosci"
                  target="_blank"
                  rel="noopener"
                  className="text-accent underline"
                >
                  {chunks}
                </Link>
              ),
            })}
          </span>
        </label>
        {err.acceptTerms ? (
          <p id="acceptTerms-error" className="text-sm font-bold text-warn">
            {err.acceptTerms}
          </p>
        ) : null}
      </div>
      <SubmitButton pending={pending}>{t("auth.register.submit")}</SubmitButton>
      <p className="text-sm">
        {t("auth.register.haveAccount")}{" "}
        <Link href="/logowanie" className="text-accent underline">
          {t("auth.register.login")}
        </Link>
      </p>
    </form>
  );
}
