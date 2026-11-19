"use client";

import { employeeDocumentSchema, employeeSchema } from "@cleanflow/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, SubmitButton, TextField, useFocusFirstError } from "@/components/form";
import { apiDelete, apiPatch, apiPost } from "@/lib/api-client";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";
import { formatDate } from "@/lib/format";
import { groszeToZloty, zlotyToGrosze } from "@/lib/money";
import { EmployeeFields } from "../employee-fields";

export interface EmployeeDocument {
  id: string;
  label: string;
  expiresAt: string;
  notes: string | null;
}

export interface EmployeeDetailData {
  id: string;
  fullName: string;
  employmentType: "umowa_o_prace" | "zlecenie" | "b2b" | "inne";
  rateType: "hourly" | "piece";
  rateCents: number;
  qualifications: string[];
  languages: string[];
  phone: string | null;
  email: string | null;
  active: boolean;
  notes: string | null;
  documents: EmployeeDocument[];
}

export function EmployeeDetail({ employee }: { employee: EmployeeDetailData }) {
  return (
    <>
      <EditEmployeeForm employee={employee} />
      <DocumentsSection employeeId={employee.id} initialDocuments={employee.documents} />
      <DeleteEmployeeSection employeeId={employee.id} />
    </>
  );
}

function EditEmployeeForm({ employee }: { employee: EmployeeDetailData }) {
  const t = useTranslations("employees.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [rateType, setRateType] = useState<"hourly" | "piece">(employee.rateType);
  const [active, setActive] = useState(employee.active);
  const [qualifications, setQualifications] = useState<string[]>(employee.qualifications);
  const [languages, setLanguages] = useState<string[]>(employee.languages);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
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
    setDone(false);
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPatch(`/employees/${employee.id}`, v.data);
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
      <EmployeeFields
        rateType={rateType}
        onRateTypeChange={setRateType}
        defaultEmploymentType={employee.employmentType}
        defaults={{
          fullName: employee.fullName,
          rateZl: groszeToZloty(employee.rateCents),
          phone: employee.phone ?? "",
          email: employee.email ?? "",
          notes: employee.notes ?? "",
        }}
        active={active}
        onActiveChange={setActive}
        qualifications={qualifications}
        onQualificationsChange={setQualifications}
        languages={languages}
        onLanguagesChange={setLanguages}
        errors={errors.fields}
      />
      <SubmitButton pending={pending}>{t("save")}</SubmitButton>
    </form>
  );
}

function DeleteEmployeeSection({ employeeId }: { employeeId: string }) {
  const t = useTranslations("employees.delete");
  const msg = useErrorMessages();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);

  async function remove() {
    setPending(true);
    try {
      const res = await apiDelete(`/employees/${employeeId}`);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        setConfirming(false);
        return;
      }
      router.push("/pracownicy");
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

function DocumentsSection({
  employeeId,
  initialDocuments,
}: {
  employeeId: string;
  initialDocuments: EmployeeDocument[];
}) {
  const t = useTranslations("employees.documents");
  const [documents, setDocuments] = useState(initialDocuments);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const isExpired = (d: string) => new Date(d) < today;

  return (
    <section className="flex flex-col gap-4 border-t border-line pt-6">
      <div>
        <h2 className="text-xl font-bold">{t("heading")}</h2>
        <p className="text-ink-muted">{t("intro")}</p>
      </div>

      {documents.length === 0 && !adding ? <p className="text-ink-muted">{t("empty")}</p> : null}

      <ul className="flex flex-col gap-3">
        {documents.map((doc) =>
          editingId === doc.id ? (
            <li key={doc.id}>
              <DocumentForm
                employeeId={employeeId}
                document={doc}
                onSaved={(updated) => {
                  setDocuments((d) => d.map((x) => (x.id === updated.id ? updated : x)));
                  setEditingId(null);
                }}
                onCancel={() => {
                  setEditingId(null);
                }}
              />
            </li>
          ) : (
            <li
              key={doc.id}
              className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold">{doc.label}</p>
                  <p
                    className={isExpired(doc.expiresAt) ? "font-bold text-warn" : "text-ink-muted"}
                  >
                    {t("expires")} {formatDate(doc.expiresAt)}
                    {isExpired(doc.expiresAt) ? ` — ${t("expired")}` : ""}
                  </p>
                  {doc.notes ? <p className="text-sm text-ink-muted">{doc.notes}</p> : null}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(doc.id);
                    }}
                    className="rounded-card border border-line px-3 py-1.5 text-sm"
                  >
                    {t("edit")}
                  </button>
                  <DeleteDocumentButton
                    employeeId={employeeId}
                    docId={doc.id}
                    onDeleted={() => {
                      setDocuments((d) => d.filter((x) => x.id !== doc.id));
                    }}
                  />
                </div>
              </div>
            </li>
          ),
        )}
      </ul>

      {adding ? (
        <DocumentForm
          employeeId={employeeId}
          onSaved={(created) => {
            setDocuments((d) => [...d, created]);
            setAdding(false);
          }}
          onCancel={() => {
            setAdding(false);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setAdding(true);
          }}
          className="self-start rounded-card border border-line px-4 py-2"
        >
          {t("new")}
        </button>
      )}
    </section>
  );
}

function DocumentForm({
  employeeId,
  document,
  onSaved,
  onCancel,
}: {
  employeeId: string;
  document?: EmployeeDocument;
  onSaved: (doc: EmployeeDocument) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("employees.documents");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(employeeDocumentSchema, {
      label: f.get("label"),
      expiresAt: f.get("expiresAt"),
      notes: f.get("notes"),
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = document
        ? await apiPatch<EmployeeDocument>(
            `/employees/${employeeId}/documents/${document.id}`,
            v.data,
          )
        : await apiPost<EmployeeDocument>(`/employees/${employeeId}/documents`, v.data);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        return;
      }
      onSaved(res.data);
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
      className="flex max-w-xl flex-col gap-4 rounded-card border border-line p-4"
    >
      <FormAlert>{errors.general}</FormAlert>
      <TextField
        name="label"
        label={t("label")}
        required
        defaultValue={document?.label}
        error={errors.fields.label}
      />
      <TextField
        name="expiresAt"
        type="date"
        label={t("expiresAt")}
        required
        defaultValue={document?.expiresAt}
        error={errors.fields.expiresAt}
      />
      <TextField
        name="notes"
        label={t("notes")}
        optional
        defaultValue={document?.notes ?? ""}
        error={errors.fields.notes}
      />
      <div className="flex gap-2">
        <SubmitButton pending={pending}>{t("save")}</SubmitButton>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-card border border-line px-4 py-2"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

function DeleteDocumentButton({
  employeeId,
  docId,
  onDeleted,
}: {
  employeeId: string;
  docId: string;
  onDeleted: () => void;
}) {
  const t = useTranslations("employees.documents");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function remove() {
    setPending(true);
    try {
      const res = await apiDelete(`/employees/${employeeId}/documents/${docId}`);
      if (res.ok) onDeleted();
    } finally {
      setPending(false);
      setConfirming(false);
    }
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-sm">{t("deleteConfirm")}</span>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            void remove();
          }}
          className="rounded-card bg-warn px-3 py-1.5 text-sm font-bold text-white disabled:opacity-70"
        >
          {t("delete")}
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
          }}
          className="rounded-card border border-line px-3 py-1.5 text-sm"
        >
          {t("cancel")}
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        setConfirming(true);
      }}
      className="rounded-card border border-warn px-3 py-1.5 text-sm text-warn"
    >
      {t("delete")}
    </button>
  );
}
