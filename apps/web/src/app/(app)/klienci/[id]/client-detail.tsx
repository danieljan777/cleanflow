"use client";

import { clientSchema, clientSiteSchema } from "@cleanflow/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type SubmitEvent, useRef, useState } from "react";
import { FormAlert, SubmitButton, TextField, useFocusFirstError } from "@/components/form";
import { apiDelete, apiPatch, apiPost } from "@/lib/api-client";
import { useFeatures } from "@/lib/features";
import {
  apiErrorsToForm,
  type FormErrors,
  NO_ERRORS,
  useErrorMessages,
  validate,
} from "@/lib/form";
import { ClientFields } from "../client-fields";
import { RegistryAddressPicker } from "../registry-address-picker";
import { SiteLocation } from "./site-location";

export interface ClientSite {
  id: string;
  label: string;
  address: string;
  accessNotes: string | null;
  /** Lokalizacja ustalona geokoderem (krok 10a); komplet pól albo same `null`. */
  latitude: number | null;
  longitude: number | null;
  geocodeAccuracy: number | null;
  geocodeSource: string | null;
  geocodedAt: string | null;
}

export interface ClientDetailData {
  id: string;
  kind: "individual" | "company";
  name: string;
  nip: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  sites: ClientSite[];
}

export function ClientDetail({ client }: { client: ClientDetailData }) {
  return (
    <>
      <EditClientForm client={client} />
      <SitesSection
        clientId={client.id}
        nip={client.kind === "company" ? client.nip : null}
        initialSites={client.sites}
      />
      <DeleteClientSection clientId={client.id} />
    </>
  );
}

function EditClientForm({ client }: { client: ClientDetailData }) {
  const t = useTranslations("clients.form");
  const msg = useErrorMessages();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<"individual" | "company">(client.kind);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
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
    setDone(false);
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = await apiPatch(`/clients/${client.id}`, v.data);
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
    <section className="flex flex-col gap-4">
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
        <ClientFields
          kind={kind}
          onKindChange={setKind}
          defaults={{
            name: client.name,
            nip: client.nip ?? "",
            email: client.email ?? "",
            phone: client.phone ?? "",
            notes: client.notes ?? "",
          }}
          errors={errors.fields}
        />
        <SubmitButton pending={pending}>{t("save")}</SubmitButton>
      </form>
    </section>
  );
}

function DeleteClientSection({ clientId }: { clientId: string }) {
  const t = useTranslations("clients.delete");
  const msg = useErrorMessages();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);

  async function remove() {
    setPending(true);
    try {
      const res = await apiDelete(`/clients/${clientId}`);
      if (!res.ok) {
        setErrors(apiErrorsToForm(res, msg));
        setConfirming(false);
        return;
      }
      router.push("/klienci");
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

function SitesSection({
  clientId,
  nip,
  initialSites,
}: {
  clientId: string;
  /** NIP zapisany przy kliencie firmowym (źródło adresu z rejestru); `null` = brak przycisku. */
  nip: string | null;
  initialSites: ClientSite[];
}) {
  const t = useTranslations("clients.sites");
  const [sites, setSites] = useState(initialSites);
  const features = useFeatures();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  return (
    <section className="flex flex-col gap-4 border-t border-line pt-6">
      <div>
        <h2 className="text-xl font-bold">{t("heading")}</h2>
        <p className="text-ink-muted">{t("intro")}</p>
      </div>

      {sites.length === 0 && !adding ? <p className="text-ink-muted">{t("empty")}</p> : null}

      <ul className="flex flex-col gap-3">
        {sites.map((site) =>
          editingId === site.id ? (
            <li key={site.id}>
              <SiteForm
                clientId={clientId}
                nip={nip}
                site={site}
                onSaved={(updated) => {
                  setSites((s) => s.map((x) => (x.id === updated.id ? updated : x)));
                  setEditingId(null);
                }}
                onCancel={() => {
                  setEditingId(null);
                }}
              />
            </li>
          ) : (
            <li
              key={site.id}
              className="flex flex-col gap-2 rounded-card bg-surface p-4 shadow-card"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold">{site.label}</p>
                  <p className="text-ink-muted">{site.address}</p>
                  {site.accessNotes ? (
                    <p className="text-sm text-ink-muted">{site.accessNotes}</p>
                  ) : null}
                  <div className="mt-2">
                    <SiteLocation
                      clientId={clientId}
                      site={site}
                      geocodingEnabled={features?.geocoding === true}
                      onUpdated={(updated) => {
                        setSites((s) => s.map((x) => (x.id === updated.id ? updated : x)));
                      }}
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(site.id);
                    }}
                    className="rounded-card border border-line px-3 py-1.5 text-sm"
                  >
                    {t("edit")}
                  </button>
                  <DeleteSiteButton
                    clientId={clientId}
                    siteId={site.id}
                    onDeleted={() => {
                      setSites((s) => s.filter((x) => x.id !== site.id));
                    }}
                  />
                </div>
              </div>
            </li>
          ),
        )}
      </ul>

      {adding ? (
        <SiteForm
          clientId={clientId}
          nip={nip}
          onSaved={(created) => {
            setSites((s) => [...s, created]);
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

function SiteForm({
  clientId,
  nip,
  site,
  onSaved,
  onCancel,
}: {
  clientId: string;
  nip: string | null;
  site?: ClientSite;
  onSaved: (site: ClientSite) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("clients.sites");
  const msg = useErrorMessages();
  const formRef = useRef<HTMLFormElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  useFocusFirstError(errors.fields, formRef);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    const v = validate(clientSiteSchema, {
      label: f.get("label"),
      address: f.get("address"),
      accessNotes: f.get("accessNotes"),
    });
    if (!v.ok) {
      setErrors({ general: null, fields: msg.fields(v.codes) });
      return;
    }
    setPending(true);
    try {
      const res = site
        ? await apiPatch<ClientSite>(`/clients/${clientId}/sites/${site.id}`, v.data)
        : await apiPost<ClientSite>(`/clients/${clientId}/sites`, v.data);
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
        inputRef={labelRef}
        defaultValue={site?.label}
        error={errors.fields.label}
      />
      <TextField
        name="address"
        label={t("address")}
        required
        inputRef={addressRef}
        defaultValue={site?.address}
        error={errors.fields.address}
      />
      {nip ? <RegistryAddressPicker nip={nip} addressRef={addressRef} labelRef={labelRef} /> : null}
      <TextField
        name="accessNotes"
        label={t("accessNotes")}
        optional
        defaultValue={site?.accessNotes ?? ""}
        error={errors.fields.accessNotes}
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

function DeleteSiteButton({
  clientId,
  siteId,
  onDeleted,
}: {
  clientId: string;
  siteId: string;
  onDeleted: () => void;
}) {
  const t = useTranslations("clients.sites");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function remove() {
    setPending(true);
    try {
      const res = await apiDelete(`/clients/${clientId}/sites/${siteId}`);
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
