import { Body, Controller, Get, Put, Req } from "@nestjs/common";
import { tenantProfileSchema } from "@cleanflow/shared";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { assertNotDemoTenant } from "../auth/demo-lock.js";
import { authOf, parse } from "../auth/http.js";
import { Roles } from "../auth/roles.decorator.js";
import { DatabaseService } from "../infra/database.service.js";
import { TenantProfileService } from "./tenant-profile.service.js";

/**
 * Profil firmy (Etap 3, krok 11c-1): dane sprzedawcy do faktur. Odczyt: właściciel, kierownik i księgowa;
 * zapis: właściciel i księgowa (to dane podatkowe). Konto demo jest współdzielone, więc nie można go zmieniać.
 */
@Controller("tenant/profile")
export class TenantProfileController {
  constructor(
    private readonly profile: TenantProfileService,
    private readonly db: DatabaseService,
  ) {}

  @Get()
  @Roles("owner", "manager", "accountant")
  get(@Req() req: AuthedRequest) {
    return this.profile.get(authOf(req).tenantId);
  }

  @Put()
  @Roles("owner", "accountant")
  async update(@Body() body: unknown, @Req() req: AuthedRequest) {
    const { tenantId } = authOf(req);
    await assertNotDemoTenant(this.db, tenantId);
    return this.profile.update(tenantId, parse(tenantProfileSchema, body));
  }
}
