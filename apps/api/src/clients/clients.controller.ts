import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { clientSchema, clientSiteSchema } from "@cleanflow/shared";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { ApiError } from "../auth/errors.js";
import { authOf, parse } from "../auth/http.js";
import { ClientsService } from "./clients.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parametr ścieżki w złym formacie = "nie istnieje" z punktu widzenia wywołującego. */
function pathId(id: string, code: string): string {
  if (!UUID.test(id)) throw new ApiError(HttpStatus.NOT_FOUND, code);
  return id;
}

/** Klienci i obiekty (krok 1, Etap 2 – CRM). Patrz `clients.service.ts` dla izolacji firm. */
@Controller("clients")
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(clientSchema, body);
    return this.clients.create(authOf(req).tenantId, input);
  }

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.clients.list(authOf(req).tenantId);
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.clients.get(authOf(req).tenantId, pathId(id, "clients.not_found"));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(clientSchema, body);
    return this.clients.update(authOf(req).tenantId, pathId(id, "clients.not_found"), input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.clients.remove(authOf(req).tenantId, pathId(id, "clients.not_found"));
  }

  @Post(":id/sites")
  addSite(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(clientSiteSchema, body);
    return this.clients.addSite(authOf(req).tenantId, pathId(id, "clients.not_found"), input);
  }

  @Patch(":id/sites/:siteId")
  updateSite(
    @Param("id") id: string,
    @Param("siteId") siteId: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const input = parse(clientSiteSchema, body);
    return this.clients.updateSite(
      authOf(req).tenantId,
      pathId(id, "clients.not_found"),
      pathId(siteId, "clients.site_not_found"),
      input,
    );
  }

  @Delete(":id/sites/:siteId")
  @HttpCode(HttpStatus.NO_CONTENT)
  removeSite(@Param("id") id: string, @Param("siteId") siteId: string, @Req() req: AuthedRequest) {
    return this.clients.removeSite(
      authOf(req).tenantId,
      pathId(id, "clients.not_found"),
      pathId(siteId, "clients.site_not_found"),
    );
  }
}
