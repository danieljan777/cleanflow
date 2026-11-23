import { Controller, HttpCode, HttpStatus, Param, Post, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { ApiError } from "../auth/errors.js";
import { authOf, withRetryAfter } from "../auth/http.js";
import { GeocodingService } from "./geocoding.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ustalenie lokalizacji obiektu klienta z adresu (krok 10a). Patrz `geocoding.service.ts`. */
@Controller("clients")
export class GeocodingController {
  constructor(private readonly geocoding: GeocodingService) {}

  @Post(":id/sites/:siteId/geocode")
  @HttpCode(HttpStatus.OK)
  geocode(
    @Param("id") id: string,
    @Param("siteId") siteId: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Parametr ścieżki w złym formacie = „nie istnieje” (jak w pozostałych kontrolerach).
    if (!UUID.test(id) || !UUID.test(siteId)) {
      throw new ApiError(HttpStatus.NOT_FOUND, "clients.site_not_found");
    }
    return withRetryAfter(res, () => this.geocoding.geocodeSite(authOf(req).tenantId, id, siteId));
  }
}
