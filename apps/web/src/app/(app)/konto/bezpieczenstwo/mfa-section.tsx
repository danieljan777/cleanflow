"use client";

import { mfaCodeSchema, mfaDisableSchema } from "@cleanflow/shared";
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
import { MfaSetupWizard } from "@/components/mfa-setup-wizard";
import { RecoveryCodes } from "@/components/recovery-codes";
import { apiPost } from "@/lib/api-client";
import { LOW_RECOVERY_CODES } from "@/lib/mfa-reminder";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
  wrongPasswordAsField,
} from "@/lib/form";

interface Props {
  email: string;
  enabled: boolean;
  required: boolean;
  recoveryCodesLeft: number;
}

/** Sekcja 2FA: kreator (gdy wyłączone) albo status + nowe kody + wyłączanie (gdy włączone). */
export function MfaSection({ email, enabled, required, recoveryCodesLeft }: Props) {
  const t = useTranslations("security.mfa");
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<"none" | "regenerate" | "disable">("none");
  const [newCodes, setNewCodes] = useState<string[] | null>(null);

  const refresh = (text: string) => {
    setNotice(text);
    setPanel("none");
    setNewCodes(null);
    router.refresh();
  };

  return (
    <section aria-labelledby="mfa-heading" className="flex flex-col gap-4 print:block">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="mfa-heading" className="text-xl font-bold print:hidden">
          {t("heading")}
        </h2>
        <span
          data-testid="mfa-status"
          className={`rounded-full px-2.5 py-0.5 text-sm font-bold print:hidden ${enabled ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn"}`}
        >
          {enabled ? t("statusOn") : t("statusOff")}
        </span>
      </div>
      <p className="text-ink-muted print:hidden">{t("about")}</p>
      {notice ? <FormAlert tone="info">{notice}</FormAlert> : null}

      {newCodes ? (
        <RecoveryCodes
          codes={newCodes}
          email={email}
          onDone={() => {
            refresh(t("enabledNotice"));
          }}
        />
      ) : !enabled ? (
        <MfaSetupWizard
          email={email}
          onDone={() => {
            refresh(t("enabledNotice"));
          }}
        />
      ) : (
        <div className="flex flex-col gap-3 print:hidden">
          <p data-testid="mfa-codes-left">
            {t("codesLeft", { count: recoveryCodesLeft })}
            {recoveryCodesLeft <= LOW_RECOVERY_CODES ? (
              <strong className="block text-warn">{t("codesLow")}</strong>
            ) : null}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-expanded={panel === "regenerate"}
              onClick={() => {
                setPanel(panel === "regenerate" ? "none" : "regenerate");
              }}
              className="rounded-card border border-line px-3 py-2"
            >
              {t("regenerate")}
            </button>
            <button
              type="button"
              aria-expanded={panel === "disable"}
              onClick={() => {
                setPanel(panel === "disable" ? "none" : "disable");
              }}
              className="rounded-card border border-warn px-3 py-2 text-warn"
            >
              {t("disable")}
            </button>
          </div>
          {panel === "regenerate" ? <RegenerateForm onCodes={setNewCodes} /> : null}
          {panel === "disable" ? (
            <DisableForm
              required={required}
              onDone={() => {
                refresh(t("disabledNotice"));
              }}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

function RegenerateForm({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const t = useTranslations("security.mfa");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const v = validate(mfaCodeSchema, { code: new FormData(e.currentTarget).get("code") });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost<{ recoveryCodes: string[] }>("/auth/mfa/recovery-codes", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      onCodes(res.data.recoveryCodes);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        void submit(e);
      }}
      noValidate
      className="flex flex-col gap-3 rounded-card border border-line p-4"
    >
      <p>{t("regenerateIntro")}</p>
      <FormAlert>{errors.general}</FormAlert>
      <TextField
        name="code"
        label={t("code")}
        autoComplete="one-time-code"
        inputMode="numeric"
        required
        error={errors.fields.code}
        className="max-w-48 font-mono tracking-widest"
      />
      <SubmitButton pending={pending}>{t("regenerateSubmit")}</SubmitButton>
    </form>
  );
}

function DisableForm({ required, onDone }: { required: boolean; onDone: () => void }) {
  const t = useTranslations("security.mfa");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(mfaDisableSchema, { password: f.get("password"), code: f.get("code") });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost("/auth/mfa/disable", v.data);
      if (!res.ok) {
        setErrors(wrongPasswordAsField(res, "password", msg));
        return;
      }
      onDone();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        void submit(e);
      }}
      noValidate
      className="flex flex-col gap-3 rounded-card border border-warn p-4"
    >
      <p>{t("disableIntro")}</p>
      {required ? <p className="font-bold text-warn">{t("disableRequired")}</p> : null}
      <FormAlert>{errors.general}</FormAlert>
      <PasswordField
        name="password"
        label={t("password")}
        autoComplete="current-password"
        required
        error={errors.fields.password}
      />
      <TextField
        name="code"
        label={t("codeOrRecovery")}
        autoComplete="one-time-code"
        required
        error={errors.fields.code}
        className="max-w-60 font-mono tracking-widest"
      />
      <SubmitButton pending={pending}>{t("disableSubmit")}</SubmitButton>
    </form>
  );
}
