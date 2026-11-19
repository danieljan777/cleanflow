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
import { serviceSchema } from "@cleanflow/shared";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { ApiError } from "../auth/errors.js";
import { authOf, parse } from "../auth/http.js";
import { ServicesService } from "./services.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parametr ścieżki w złym formacie = "nie istnieje" z punktu widzenia wywołującego. */
function pathId(id: string, code: string): string {
  if (!UUID.test(id)) throw new ApiError(HttpStatus.NOT_FOUND, code);
  return id;
}

/** Katalog usług (Etap 2, krok 3). Patrz `services.service.ts` dla izolacji firm. */
@Controller("services")
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(serviceSchema, body);
    return this.services.create(authOf(req).tenantId, input);
  }

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.services.list(authOf(req).tenantId);
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.services.get(authOf(req).tenantId, pathId(id, "services.not_found"));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(serviceSchema, body);
    return this.services.update(authOf(req).tenantId, pathId(id, "services.not_found"), input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.services.remove(authOf(req).tenantId, pathId(id, "services.not_found"));
  }
}
