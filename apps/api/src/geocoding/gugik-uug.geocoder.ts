import { Logger } from "@nestjs/common";
import { z } from "zod";
import type { AppConfig } from "../config/config.js";
import { type GeocodeHit, type Geocoder, GeocoderUnavailableError } from "./geocoder.js";

/** Odpowiedzi UUG są małe; większa oznacza coś niepokojącego i nie czytamy jej dalej. */
const MAX_BODY_BYTES = 256 * 1024;

/** Dwa najlepsze wyniki o tak zbliżonej dokładności i różnych położeniach = niejednoznaczne. */
const AMBIGUITY_GAP = 0.05;
/** Różnica położeń (stopnie, ok. 50 m), od której dwa kandydaty uznajemy za różne miejsca. */
const DIFFERENT_PLACE_DEG = 0.0005;
/** Ramka Polski (WGS84) – wynik spoza niej to błąd dopasowania albo usługi, nie nasz obiekt. */
const POLAND = { latMin: 48.9, latMax: 55.0, lngMin: 14.0, lngMax: 24.2 } as const;

/**
 * Kształt odpowiedzi UUG ustalony na prawdziwych zapytaniach (22–23.11.2026): `results` to obiekt
 * z kluczami „1”, „2”…, albo `null` gdy brak wyniku; współrzędne (`x` = długość, `y` = szerokość przy
 * `srid=4326`) i dokładność to TEKSTY. Przyjmujemy tylko pola, których używamy.
 */
const candidateSchema = z.object({
  number: z.string().nullish(),
  x: z.string(),
  y: z.string(),
  accuracy: z.string(),
});
const responseSchema = z.object({ results: z.record(z.string(), candidateSchema).nullish() });

/**
 * Adapter Uniwersalnej Usługi Geokodowania GUGiK (`GET {url}/?request=GetAddress&address=…&srid=4326`).
 * Usługa ZAWSZE zwraca „najbliższe” wyniki, także złe (np. „Puławska 88” → „Bysławska 88”, 0,53), więc:
 * - akceptujemy tylko dokładność ≥ `GEOCODER_MIN_ACCURACY` (domyślnie 0,8),
 * - ignorujemy wyniki bez numeru budynku (przybliżenie do ulicy, nie do adresu),
 * - odrzucamy wynik niejednoznaczny i spoza Polski.
 * Bez ponowień (limity nieopublikowane), z limitem czasu i rozmiaru odpowiedzi.
 */
export class GugikUugGeocoder implements Geocoder {
  readonly enabled = true;
  private readonly logger = new Logger(GugikUugGeocoder.name);

  constructor(private readonly config: AppConfig) {}

  async geocode(query: string): Promise<GeocodeHit | null> {
    const params = new URLSearchParams({
      request: "GetAddress",
      address: query,
      srid: "4326",
      accuracy: String(this.config.GEOCODER_MIN_ACCURACY),
    });
    let status: number;
    let raw: string;
    try {
      const res = await fetch(`${this.config.GEOCODER_URL}/?${params.toString()}`, {
        headers: { Accept: "application/json", "User-Agent": "CleanFlow" },
        signal: AbortSignal.timeout(this.config.GEOCODER_TIMEOUT_MS),
        redirect: "error",
      });
      status = res.status;
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength > MAX_BODY_BYTES) throw new Error("odpowiedź zbyt duża");
      raw = new TextDecoder().decode(bytes);
    } catch (e) {
      this.logger.warn(`UUG: zapytanie nie powiodło się (${(e as Error).name})`);
      throw new GeocoderUnavailableError("UUG: brak odpowiedzi");
    }
    if (status !== 200) {
      this.logger.warn(`UUG: HTTP ${String(status)}`);
      throw new GeocoderUnavailableError(`UUG: HTTP ${String(status)}`);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      this.logger.warn("UUG: odpowiedź nie jest JSON-em");
      throw new GeocoderUnavailableError("UUG: odpowiedź nie jest JSON-em");
    }
    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) {
      this.logger.warn("UUG: odpowiedź niezgodna z oczekiwanym kształtem");
      throw new GeocoderUnavailableError("UUG: niezgodna struktura odpowiedzi");
    }

    const candidates = Object.values(parsed.data.results ?? {})
      .filter((c) => c.number !== null && c.number !== undefined && c.number !== "")
      .map((c) => ({
        longitude: Number(c.x),
        latitude: Number(c.y),
        accuracy: Number(c.accuracy),
      }))
      .filter((c) => [c.longitude, c.latitude, c.accuracy].every(Number.isFinite))
      .sort((a, b) => b.accuracy - a.accuracy);

    const best = candidates[0];
    if (!best || best.accuracy < this.config.GEOCODER_MIN_ACCURACY) return null;
    const inPoland =
      best.latitude >= POLAND.latMin &&
      best.latitude <= POLAND.latMax &&
      best.longitude >= POLAND.lngMin &&
      best.longitude <= POLAND.lngMax;
    if (!inPoland) return null;

    const second = candidates[1];
    if (
      second &&
      second.accuracy >= this.config.GEOCODER_MIN_ACCURACY &&
      best.accuracy - second.accuracy < AMBIGUITY_GAP &&
      (Math.abs(best.latitude - second.latitude) > DIFFERENT_PLACE_DEG ||
        Math.abs(best.longitude - second.longitude) > DIFFERENT_PLACE_DEG)
    ) {
      return null;
    }
    return { ...best, source: "gugik-uug" };
  }
}
