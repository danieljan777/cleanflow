/**
 * Geokoder adresów obiektów (krok 10a). Interfejs, bo dostawca może się zmienić (GUGiK nie publikuje
 * limitów ani SLA, a Regulamin Geoportalu zastrzega jednostronną zmianę warunków) i bo adresów
 * klientów (dane osobowe) nie wolno wysyłać nigdzie bez świadomej decyzji – domyślny dostawca to
 * `DisabledGeocoder`.
 */
export type GeocodeSource = "gugik-uug";

export interface GeocodeHit {
  /** WGS84. */
  latitude: number;
  longitude: number;
  /** Dokładność dopasowania 0–1 (zgłoszona przez dostawcę). */
  accuracy: number;
  source: GeocodeSource;
}

export interface Geocoder {
  /** `false` = nic nie opuszcza aplikacji, serwis odpowiada „geokodowanie wyłączone”. */
  readonly enabled: boolean;
  /**
   * @param query adres w formacie „Miejscowość, Ulica Numer” (z `parsePolishAddress`).
   * @returns `null`, gdy nie ustalono lokalizacji: brak wyniku, zbyt niska dokładność albo wynik
   *          niejednoznaczny. Lepiej „nie ustalono” niż zapisana, błędna lokalizacja.
   * @throws GeocoderUnavailableError przy awarii (sieć, czas, kod HTTP, nieznany format).
   */
  geocode(query: string): Promise<GeocodeHit | null>;
}

/** Token wstrzykiwania implementacji w NestJS. */
export const GEOCODER = Symbol("GEOCODER");

export class GeocoderUnavailableError extends Error {
  override name = "GeocoderUnavailableError";
}

/** Domyślny dostawca: żaden adres nie jest wysyłany na zewnątrz. */
export class DisabledGeocoder implements Geocoder {
  readonly enabled = false;

  geocode(): Promise<GeocodeHit | null> {
    return Promise.reject(new GeocoderUnavailableError("Geokodowanie jest wyłączone"));
  }
}
