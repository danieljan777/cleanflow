import { z } from "zod";

/**
 * Schemat walidacji katalogu usług (Etap 2, krok 3) – wspólny dla API i formularzy.
 * Cena jest w GROSZACH (liczba całkowita) – przeliczenie zł↔grosze robi warstwa formularza,
 * ten schemat przyjmuje już liczbę całkowitą, żeby uniknąć błędów zaokrągleń w walidacji.
 */
export const SERVICE_UNITS = ["m2", "godzina", "sztuka", "okno"] as const;
export type ServiceUnit = (typeof SERVICE_UNITS)[number];

const requiredText = (prefix: string, max: number) =>
  z
    .string({ error: `${prefix}_required` })
    .trim()
    .min(1, { error: `${prefix}_required` })
    .max(max, { error: `${prefix}_too_long` });

const checklistItem = requiredText("checklist_item", 200);

export const serviceSchema = z.object({
  name: requiredText("name", 200),
  unit: z.enum(SERVICE_UNITS, { error: "unit_invalid" }),
  basePriceCents: z
    .number({ error: "base_price_required" })
    .int({ error: "base_price_invalid" })
    .min(0, { error: "base_price_invalid" })
    .max(100_000_000, { error: "base_price_too_large" }),
  normMinutes: z
    .number()
    .int({ error: "norm_minutes_invalid" })
    .positive({ error: "norm_minutes_invalid" })
    .max(100_000, { error: "norm_minutes_too_large" })
    .optional()
    .nullable()
    .transform((v) => v ?? undefined),
  defaultChecklist: z.array(checklistItem).max(50, { error: "checklist_too_long" }).default([]),
});
export type ServiceInput = z.infer<typeof serviceSchema>;
