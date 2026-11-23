import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import { parsePolishAddress } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import { ApiError, RateLimitedError } from "../auth/errors.js";
import { RateLimiter } from "../auth/rate-limiter.js";
import { SITE_COLUMNS, toSite } from "../clients/clients.service.js";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { DatabaseService } from "../infra/database.service.js";
import { GEOCODER, type Geocoder, GeocoderUnavailableError } from "./geocoder.js";

const TENANT_WINDOW_S = 60 * 60;

/**
 * Ustalanie lokalizacji obiektu klienta z jego adresu (krok 10a). Wyłącznie NA ŻĄDANIE użytkownika
 * (nie przy zapisie): wysłanie adresu do zewnętrznej usługi jest świadomym aktem, nie dzieje się w
 * tle. Nic nie opuszcza aplikacji, dopóki `GEOCODER_PROVIDER` ma wartość „off” (domyślnie).
 *
 * Wywołanie zewnętrzne trwa ok. sekundy, w tym czasie użytkownik może zmienić adres obiektu.
 * Zapis jest więc warunkowy (`address = adres, który geokodowaliśmy`): lokalizacja starego adresu
 * nigdy nie trafia do obiektu z nowym adresem.
 */
@Injectable()
export class GeocodingService {
  constructor(
    @Inject(GEOCODER) private readonly geocoder: Geocoder,
    private readonly db: DatabaseService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async geocodeSite(tenantId: string, clientId: string, siteId: string) {
    if (!this.geocoder.enabled) {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, "geocode.disabled");
    }

    const address = await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{ address: string }>(
        sql`select address from client_sites where id = ${siteId} and client_id = ${clientId}`,
      );
      return r.rows[0]?.address;
    });
    if (address === undefined) throw new ApiError(HttpStatus.NOT_FOUND, "clients.site_not_found");

    // Adres, którego nie umiemy rozłożyć na „miejscowość, ulica numer”, nie jest wysyłany i nie
    // zużywa limitu.
    const parsed = parsePolishAddress(address);
    if (!parsed.ok) {
      throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, "geocode.address_incomplete");
    }

    const limit = await this.limiter.hit(
      `geocode:tenant:${tenantId}`,
      this.config.GEOCODE_TENANT_LIMIT_PER_HOUR,
      TENANT_WINDOW_S,
    );
    if (!limit.allowed) throw new RateLimitedError("geocode.rate_limited", limit.retryAfterS);

    let hit;
    try {
      hit = await this.geocoder.geocode(parsed.query);
    } catch (e) {
      if (e instanceof GeocoderUnavailableError) {
        throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, "geocode.unavailable");
      }
      throw e;
    }
    if (!hit) throw new ApiError(HttpStatus.NOT_FOUND, "geocode.not_found");

    return withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{
        id: string;
        client_id: string;
        label: string;
        address: string;
        access_notes: string | null;
        latitude: number | null;
        longitude: number | null;
        geocode_accuracy: number | null;
        geocode_source: string | null;
        geocoded_at: Date | null;
        created_at: Date;
        updated_at: Date;
      }>(sql`
        update client_sites set
          latitude = ${hit.latitude}, longitude = ${hit.longitude},
          geocode_accuracy = ${hit.accuracy}, geocode_source = ${hit.source}, geocoded_at = now()
        where id = ${siteId} and client_id = ${clientId} and address = ${address}
        returning ${SITE_COLUMNS}
      `);
      const row = r.rows[0];
      // Adres (albo sam obiekt) zmienił się w trakcie zapytania – wynik dotyczy już nieaktualnego adresu.
      if (!row) throw new ApiError(HttpStatus.CONFLICT, "geocode.address_changed");
      return toSite(row);
    });
  }
}
