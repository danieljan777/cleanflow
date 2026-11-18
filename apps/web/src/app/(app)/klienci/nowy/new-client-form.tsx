"use client";

import { clientSchema } from "@cleanflow/shared";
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
import { ClientFields } from "../client-fields";

export function NewClientForm() {
  const t = useTranslations("clients.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<"individual" | "company">("individual");
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(clientSchema, {
      kind,
      name: f.get("name"),
      nip: f.get("nip") ?? "",
      email: f.get("email"),
      phone: f.get("phone"),
      notes: f.get("notes"),
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost<{ id: string }>("/clients", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      router.push(`/klienci/${res.data.id}`);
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
      <ClientFields kind={kind} onKindChange={setKind} errors={errors.fields} />
      <SubmitButton pending={pending}>{t("saveNew")}</SubmitButton>
    </form>
  );
}
