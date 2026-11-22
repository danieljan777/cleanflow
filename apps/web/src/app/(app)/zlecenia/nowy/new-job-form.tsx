"use client";

import { jobSchema } from "@cleanflow/shared";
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
import { groszeToZloty, parseOptionalInt, zlotyToGrosze } from "@/lib/money";
import {
  datetimeLocalToIso,
  type JobChecklistItem,
  JobFields,
  type JobClientOption,
  type JobEmployeeOption,
  type JobServiceOption,
} from "../job-fields";

export function NewJobForm({
  clients,
  employees,
  services,
}: {
  clients: JobClientOption[];
  employees: JobEmployeeOption[];
  services: JobServiceOption[];
}) {
  const t = useTranslations("jobs.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [clientId, setClientId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [status, setStatus] = useState("nowe");
  const [priceZl, setPriceZl] = useState("");
  const [durationMin, setDurationMin] = useState("");
  const [checklist, setChecklist] = useState<JobChecklistItem[]>([]);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  function applyService(service: JobServiceOption) {
    setPriceZl(groszeToZloty(service.basePriceCents));
    // Usługa bez normy nie kasuje czasu wpisanego ręcznie.
    if (service.normMinutes !== null) setDurationMin(String(service.normMinutes));
    setChecklist(service.defaultChecklist.map((label) => ({ label, done: false })));
  }

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(jobSchema, {
      clientId,
      siteId: undefined,
      employeeId,
      serviceId,
      status,
      scheduledAt: datetimeLocalToIso(f.get("scheduledAt")),
      durationMinutes: parseOptionalInt(f.get("duration")),
      priceCents: zlotyToGrosze(f.get("price")),
      checklist,
      notes: f.get("notes"),
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPost<{ id: string }>("/jobs", v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      router.push(`/zlecenia/${res.data.id}`);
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
      <JobFields
        clients={clients}
        employees={employees}
        services={services}
        clientId={clientId}
        onClientIdChange={setClientId}
        employeeId={employeeId}
        onEmployeeIdChange={setEmployeeId}
        serviceId={serviceId}
        onServiceIdChange={setServiceId}
        onApplyService={applyService}
        status={status}
        onStatusChange={setStatus}
        defaultDurationMin={durationMin}
        defaultPriceZl={priceZl}
        checklist={checklist}
        onChecklistChange={setChecklist}
        errors={errors.fields}
      />
      <SubmitButton pending={pending}>{t("saveNew")}</SubmitButton>
    </form>
  );
}
