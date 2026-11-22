"use client";

import { jobSchema } from "@cleanflow/shared";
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
import { groszeToZloty, parseOptionalInt, zlotyToGrosze } from "@/lib/money";
import {
  datetimeLocalToIso,
  isoToDatetimeLocal,
  type JobChecklistItem,
  JobFields,
  type JobClientOption,
  type JobEmployeeOption,
  type JobServiceOption,
} from "../job-fields";

export interface JobDetailData {
  id: string;
  clientId: string;
  clientName: string;
  siteId: string | null;
  employeeId: string | null;
  serviceId: string | null;
  status: string;
  scheduledAt: string | null;
  durationMinutes: number | null;
  priceCents: number;
  checklist: JobChecklistItem[];
  notes: string | null;
  conflictIds: string[];
}

export function JobDetail({
  job,
  clients,
  employees,
  services,
}: {
  job: JobDetailData;
  clients: JobClientOption[];
  employees: JobEmployeeOption[];
  services: JobServiceOption[];
}) {
  return (
    <>
      <EditJobForm job={job} clients={clients} employees={employees} services={services} />
      <DeleteJobSection jobId={job.id} />
    </>
  );
}

function EditJobForm({
  job,
  clients,
  employees,
  services,
}: {
  job: JobDetailData;
  clients: JobClientOption[];
  employees: JobEmployeeOption[];
  services: JobServiceOption[];
}) {
  const t = useTranslations("jobs.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [clientId, setClientId] = useState(job.clientId);
  const [employeeId, setEmployeeId] = useState(job.employeeId ?? "");
  const [serviceId, setServiceId] = useState(job.serviceId ?? "");
  const [status, setStatus] = useState(job.status);
  const [priceZl, setPriceZl] = useState(groszeToZloty(job.priceCents));
  const [durationMin, setDurationMin] = useState(
    job.durationMinutes === null ? "" : String(job.durationMinutes),
  );
  const [checklist, setChecklist] = useState<JobChecklistItem[]>(job.checklist);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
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
      siteId: job.siteId ?? undefined,
      employeeId,
      serviceId,
      status,
      scheduledAt: datetimeLocalToIso(f.get("scheduledAt")),
      durationMinutes: parseOptionalInt(f.get("duration")),
      priceCents: zlotyToGrosze(f.get("price")),
      checklist,
      notes: f.get("notes"),
    });
    setDone(false);
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPatch(`/jobs/${job.id}`, v.data);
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
        defaultScheduledAt={isoToDatetimeLocal(job.scheduledAt)}
        defaultDurationMin={durationMin}
        defaultPriceZl={priceZl}
        defaultNotes={job.notes ?? ""}
        checklist={checklist}
        onChecklistChange={setChecklist}
        errors={errors.fields}
      />
      <SubmitButton pending={pending}>{t("save")}</SubmitButton>
    </form>
  );
}

function DeleteJobSection({ jobId }: { jobId: string }) {
  const t = useTranslations("jobs.delete");
  const msg = useErrorMessages();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);

  async function remove() {
    setPending(true);
    try {
      const res = await apiDelete(`/jobs/${jobId}`);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        setConfirming(false);
        return;
      }
      router.push("/zlecenia");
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
