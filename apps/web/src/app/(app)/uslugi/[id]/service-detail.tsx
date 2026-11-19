"use client";

import { serviceSchema } from "@cleanflow/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, SubmitButton, useFocusFirstError } from "@/components/form";
import { apiDelete, apiPatch } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";
import { groszeToZloty, parseOptionalInt, ServiceFields, zlotyToGrosze } from "../service-fields";

export interface ServiceDetailData {
  id: string;
  name: string;
  unit: "m2" | "godzina" | "sztuka" | "okno";
  basePriceCents: number;
  normMinutes: number | null;
  defaultChecklist: string[];
}

export function ServiceDetail({ service }: { service: ServiceDetailData }) {
  return (
    <>
      <EditServiceForm service={service} />
      <DeleteServiceSection serviceId={service.id} />
    </>
  );
}

function EditServiceForm({ service }: { service: ServiceDetailData }) {
  const t = useTranslations("services.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [checklist, setChecklist] = useState<string[]>(service.defaultChecklist);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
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
    setDone(false);
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPatch(`/services/${service.id}`, v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      setErrors(NO_ERRORS);
      setDone(true);
      router.refresh();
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
      {done ? <FormAlert tone="info">{t("saved")}</FormAlert> : null}
      <FormAlert>{errors.general}</FormAlert>
      <ServiceFields
        defaultUnit={service.unit}
        defaults={{
          name: service.name,
          basePriceZl: groszeToZloty(service.basePriceCents),
          normMinutes: service.normMinutes === null ? "" : String(service.normMinutes),
        }}
        checklist={checklist}
        onChecklistChange={setChecklist}
        errors={errors.fields}
      />
      <SubmitButton pending={pending}>{t("save")}</SubmitButton>
    </form>
  );
}

function DeleteServiceSection({ serviceId }: { serviceId: string }) {
  const t = useTranslations("services.delete");
  const msg = useErrorMessages();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);

  async function remove() {
    setPending(true);
    try {
      const res = await apiDelete(`/services/${serviceId}`);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        setConfirming(false);
        return;
      }
      router.push("/uslugi");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 border-t border-line pt-6">
      <FormAlert>{errors.general}</FormAlert>
      {confirming ? (
        <div role="group" aria-label={t("confirm")} className="flex flex-col gap-3">
          <p className="font-bold">{t("confirm")}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                void remove();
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
          className="self-start rounded-card border border-warn px-4 py-2 text-warn"
        >
          {t("button")}
        </button>
      )}
    </section>
  );
}
