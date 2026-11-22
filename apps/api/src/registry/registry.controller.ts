import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { authOf, withRetryAfter } from "../auth/http.js";
import { RegistryService } from "./registry.service.js";

/** Dane firmy z rejestru po NIP (krok 9a). Wymaga sesji; limity i cache – patrz `registry.service.ts`. */
@Controller("registry")
export class RegistryController {
  constructor(private readonly registry: RegistryService) {}

  @Get("nip/:nip")
  byNip(
    @Param("nip") nip: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return withRetryAfter(res, () => this.registry.lookup(authOf(req).tenantId, nip));
  }
}
