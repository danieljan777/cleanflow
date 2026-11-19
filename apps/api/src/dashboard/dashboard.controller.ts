import { Controller, Get, Req } from "@nestjs/common";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { authOf } from "../auth/http.js";
import { DashboardService } from "./dashboard.service.js";

/** Pulpit (Etap 2, krok 7) – tylko odczyt; izolacja firm przez RLS w `dashboard.service.ts`. */
@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  get(@Req() req: AuthedRequest) {
    return this.dashboard.get(authOf(req).tenantId);
  }
}
