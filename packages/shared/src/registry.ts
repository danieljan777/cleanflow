/**
 * Dane firmy z rejestru po NIP (Etap 2, krok 9a) – wspólny kształt odpowiedzi API i frontendu.
 *
 * Celowa minimalizacja danych (RODO): z odpowiedzi rejestru przekazujemy tylko to, co służy
 * uzupełnieniu karty klienta. Pomijamy PESEL, rachunki bankowe oraz osoby (reprezentanci,
 * prokurenci, wspólnicy) – ich nie potrzebujemy do niczego w aplikacji.
 */
export const COMPANY_REGISTRY_SOURCES = ["mf-wl"] as const;
export type CompanyRegistrySource = (typeof COMPANY_REGISTRY_SOURCES)[number];

export const VAT_STATUSES = ["Czynny", "Zwolniony", "Niezarejestrowany"] as const;
export type VatStatus = (typeof VAT_STATUSES)[number];

export interface CompanyLookup {
  /** 10 cyfr, bez separatorów. */
  nip: string;
  /** Firma (nazwa) albo imię i nazwisko przedsiębiorcy – dokładnie jak w rejestrze. */
  name: string;
  /** `null`, gdy rejestr zwrócił wartość spoza znanego zbioru. */
  statusVat: VatStatus | null;
  regon: string | null;
  krs: string | null;
  /**
   * Oba adresy z rejestru MF. Specyfikacja opisuje ich znaczenie niejednoznacznie (siedziba /
   * adres rejestracyjny, dla osoby fizycznej możliwy adres zamieszkania), więc przekazujemy je
   * osobno i nie zgadujemy, który jest „właściwy” – wybór należy do użytkownika w UI.
   */
  residenceAddress: string | null;
  workingAddress: string | null;
  source: CompanyRegistrySource;
  /** Kiedy dane pobrano z rejestru (ISO, UTC) – przy odpowiedzi z cache jest to czas pierwotnego pobrania. */
  fetchedAt: string;
}
