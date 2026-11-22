import { z } from "zod";

/**
 * Schemat walidacji zleceń (Etap 2, krok 5) – wspólny dla API i formularzy.
 * Cena w GROSZACH (jak usługi/stawki) – przeliczenie zł↔grosze robi warstwa formularza.
 */
export const JOB_STATUSES = [
  "nowe",
  "zaplanowane",
  "w_drodze",
  "w_realizacji",
  "do_akceptacji",
  "zakonczone",
  "rozliczone",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const requiredText = (prefix: string, max: number) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(max, { error: `${prefix}_too_long` });

/** Pole opcjonalne: pusty tekst z formularza ("") traktowany jak brak wartości, nie błąd. */
const optionalText = (prefix: string, max: number) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v !== undefined && v.length > 0 ? v : undefined))
    .refine((v) => v === undefined || v.length <= max, { error: `${prefix}_too_long` });

const optionalUuid = (prefix: string) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v !== undefined && v !== null && v.length > 0 ? v : undefined))
    .refine((v) => v === undefined || z.uuid().safeParse(v).success, {
      error: `${prefix}_invalid`,
    });

const optionalDateTime = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v !== undefined && v !== null && v.length > 0 ? v : undefined))
  .refine((v) => v === undefined || z.iso.datetime({ offset: true }).safeParse(v).success, {
    error: "scheduled_at_invalid",
  });

const checklistItem = z.object({
  label: requiredText("checklist_item", 200),
  done: z.boolean().default(false),
});

export const jobSchema = z.object({
  clientId: z.uuid({ error: "client_id_invalid" }),
  siteId: optionalUuid("site_id"),
  employeeId: optionalUuid("employee_id"),
  serviceId: optionalUuid("service_id"),
  status: z.enum(JOB_STATUSES, { error: "status_invalid" }).default("nowe"),
  scheduledAt: optionalDateTime,
  /** Czas trwania w minutach (1–1440): z `scheduledAt` tworzy przedział do wykrywania kolizji. */
  durationMinutes: z
    .number({ error: "duration_invalid" })
    .int({ error: "duration_invalid" })
    .positive({ error: "duration_invalid" })
    .max(1440, { error: "duration_too_large" })
    .optional()
    .nullable()
    .transform((v) => v ?? undefined),
  priceCents: z
    .number({ error: "price_required" })
    .int({ error: "price_invalid" })
    .min(0, { error: "price_invalid" })
    .max(100_000_000, { error: "price_too_large" }),
  checklist: z.array(checklistItem).max(100, { error: "checklist_too_long" }).default([]),
  notes: optionalText("notes", 2000),
});
export type JobInput = z.infer<typeof jobSchema>;
