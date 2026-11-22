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
import { jobSchema } from "@cleanflow/shared";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { ApiError } from "../auth/errors.js";
import { authOf, parse } from "../auth/http.js";
import { JobsService } from "./jobs.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parametr ścieżki w złym formacie = "nie istnieje" z punktu widzenia wywołującego. */
function pathId(id: string, code: string): string {
  if (!UUID.test(id)) throw new ApiError(HttpStatus.NOT_FOUND, code);
  return id;
}

/** Zlecenia (Etap 2, krok 5). Patrz `jobs.service.ts` dla izolacji firm i walidacji odwołań. */
@Controller("jobs")
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(jobSchema, body);
    return this.jobs.create(authOf(req).tenantId, input);
  }

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.jobs.list(
      authOf(req).tenantId,
      req.query.od as string | undefined,
      req.query.do as string | undefined,
    );
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.jobs.get(authOf(req).tenantId, pathId(id, "jobs.not_found"));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(jobSchema, body);
    return this.jobs.update(authOf(req).tenantId, pathId(id, "jobs.not_found"), input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.jobs.remove(authOf(req).tenantId, pathId(id, "jobs.not_found"));
  }
}
