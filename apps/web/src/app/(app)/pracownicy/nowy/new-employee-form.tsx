"use client";

import { employeeSchema } from "@cleanflow/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, SubmitButton, useFocusFirstError } from "@/components/form";
import { apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";
import { zlotyToGrosze } from "@/lib/money";
import { EmployeeFields } from "../employee-fields";

export function NewEmployeeForm() {
  const t = useTranslations("employees.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [rateType, setRateType] = useState<"hourly" | "piece">("hourly");
  const [active, setActive] = useState(true);
  const [qualifications, setQualifications] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(employeeSchema, {
      fullName: f.get("fullName"),
      employmentType: f.get("employmentType"),
      rateType,
      rateCents: zlotyToGrosze(f.get("rate")),
      qualifications,
      languages,
      phone: f.get("phone"),
      email: f.get("email"),
      active,
      notes: f.get("notes"),
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost<{ id: string }>("/employees", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      router.push(`/pracownicy/${res.data.id}`);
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
      className="flex max-w-xl flex-col gap-4"
    >
      <FormAlert>{errors.general}</FormAlert>
      <EmployeeFields
        rateType={rateType}
        onRateTypeChange={setRateType}
        active={active}
        onActiveChange={setActive}
        qualifications={qualifications}
        onQualificationsChange={setQualifications}
        languages={languages}
        onLanguagesChange={setLanguages}
        errors={errors.fields}
      />
      <SubmitButton pending={pending}>{t("saveNew")}</SubmitButton>
    </form>
  );
}
