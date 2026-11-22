import { Inject, Injectable, Logger } from "@nestjs/common";
import { VAT_STATUSES, type VatStatus } from "@cleanflow/shared";
import { z } from "zod";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import {
  type CompanyRegistry,
  type RegistryRecord,
  RegistryRateLimitedError,
  RegistryUnavailableError,
} from "./company-registry.js";

/** Odpowiedzi rejestru są małe (kilka KB); większa oznacza coś niepokojącego, nie czytamy jej dalej. */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Kształt odpowiedzi API Wykazu podatników VAT (Swagger 1.6.2 z gov.pl). Celowo przyjmujemy tylko
 * pola, których używamy – PESEL, rachunki i osoby (reprezentanci, wspólnicy) są ignorowane już
 * przy parsowaniu i nigdy nie trafiają do reszty aplikacji (minimalizacja danych, RODO).
 * Wszystko poza nazwą jest opcjonalne, bo specyfikacja nie wskazuje innych pól wymaganych.
 */
const optionalText = z.string().nullish();
const responseSchema = z.object({
  result: z.object({
    subject: z
      .object({
        name: z.string().trim().min(1),
        statusVat: optionalText,
        regon: optionalText,
        krs: optionalText,
        residenceAddress: optionalText,
        workingAddress: optionalText,
      })
      .nullish(),
  }),
});
const errorSchema = z.object({ message: z.string().optional(), code: z.string().optional() });

const text = (v: string | null | undefined): string | null => {
  const t = v?.trim() ?? "";
  return t.length > 0 ? t : null;
};
const vatStatus = (v: string | null | undefined): VatStatus | null =>
  VAT_STATUSES.find((s) => s === v) ?? null;

/**
 * Adapter rejestru podatników VAT Ministerstwa Finansów (`GET {MF_VAT_API_URL}/search/nip/{nip}?date=`).
 * Bez klucza i bez ponowień: budżet zapytań jest bardzo mały (metoda „search” = 100 dziennie), więc
 * pojedyncza próba i szybkie, czytelne błędy są lepsze niż automatyczne powtarzanie.
 *
 * Zachowanie ustalone na środowisku testowym MF (22.11.2026): NIP spoza rejestru daje HTTP 200 z
 * `result.subject = null` (nie 404). Specyfikacja opisuje tylko 200 i 400 (`{code, message}`),
 * więc inne statusy traktujemy defensywnie: 429 = limit, reszta = niedostępność.
 */
@Injectable()
export class MfVatRegistry implements CompanyRegistry {
  private readonly logger = new Logger(MfVatRegistry.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async lookupByNip(nip: string, date: string): Promise<RegistryRecord | null> {
    const url = `${this.config.MF_VAT_API_URL}/search/nip/${nip}?date=${date}`;
    let status: number;
    let raw: string;
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "CleanFlow" },
        signal: AbortSignal.timeout(this.config.MF_VAT_TIMEOUT_MS),
        redirect: "error",
      });
      status = res.status;
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength > MAX_BODY_BYTES) {
        throw new Error(`odpowiedź większa niż ${String(MAX_BODY_BYTES)} B`);
      }
      raw = new TextDecoder().decode(bytes);
    } catch (e) {
      this.logger.warn(`MF: zapytanie nie powiodło się (${(e as Error).name})`);
      throw new RegistryUnavailableError("MF: brak odpowiedzi");
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      body = undefined;
    }

    if (status === 429) throw new RegistryRateLimitedError("MF: HTTP 429");
    if (status !== 200) {
      const err = errorSchema.safeParse(body);
      const message = err.success ? (err.data.message ?? "") : "";
      // Treść znana z kodów błędów MF: „Limit dla tego adresu IP został wyczerpany.”
      if (/limit/i.test(message)) throw new RegistryRateLimitedError("MF: limit wyczerpany");
      this.logger.warn(
        `MF: HTTP ${String(status)} ${err.success ? (err.data.code ?? "") : ""}`.trim(),
      );
      throw new RegistryUnavailableError(`MF: HTTP ${String(status)}`);
    }

    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) {
      this.logger.warn("MF: odpowiedź niezgodna ze specyfikacją");
      throw new RegistryUnavailableError("MF: niezgodna struktura odpowiedzi");
    }
    const subject = parsed.data.result.subject;
    if (!subject) return null;

    return {
      nip,
      name: subject.name,
      statusVat: vatStatus(subject.statusVat),
      regon: text(subject.regon),
      krs: text(subject.krs),
      residenceAddress: text(subject.residenceAddress),
      workingAddress: text(subject.workingAddress),
      source: "mf-wl",
    };
  }
}
