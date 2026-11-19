"use client";

import { serviceSchema } from "@cleanflow/shared";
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
import { parseOptionalInt, ServiceFields, zlotyToGrosze } from "../service-fields";

export function NewServiceForm() {
  const t = useTranslations("services.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [checklist, setChecklist] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(serviceSchema, {
      name: f.get("name"),
      unit: f.get("unit"),
      basePriceCents: zlotyToGrosze(f.get("basePrice")),
      normMinutes: parseOptionalInt(f.get("normMinutes")),
      defaultChecklist: checklist,
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost<{ id: string }>("/services", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      router.push(`/uslugi/${res.data.id}`);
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
      <ServiceFields
        checklist={checklist}
        onChecklistChange={setChecklist}
        errors={errors.fields}
      />
      <SubmitButton pending={pending}>{t("saveNew")}</SubmitButton>
    </form>
  );
}
