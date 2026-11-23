import { Controller, Get, Inject } from "@nestjs/common";
import { GEOCODER, type Geocoder } from "../geocoding/geocoder.js";

/**
 * Które funkcje zależne od konfiguracji są włączone (krok 10b). Frontend nie powinien pokazywać
 * przycisku, który i tak odpowie „wyłączone” – geokodowanie jest domyślnie wyłączone (adresy klientów
 * to dane osobowe), a jedynym źródłem prawdy jest ten sam obiekt, który serwis wykorzystuje przy
 * żądaniu. Wymaga sesji (globalny AuthGuard), jak reszta API.
 */
@Controller("features")
export class FeaturesController {
  constructor(@Inject(GEOCODER) private readonly geocoder: Geocoder) {}

  @Get()
  get() {
    return { geocoding: this.geocoder.enabled };
  }
}
