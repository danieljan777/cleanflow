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
import { employeeDocumentSchema, employeeSchema } from "@cleanflow/shared";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { ApiError } from "../auth/errors.js";
import { authOf, parse } from "../auth/http.js";
import { EmployeesService } from "./employees.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parametr ścieżki w złym formacie = "nie istnieje" z punktu widzenia wywołującego. */
function pathId(id: string, code: string): string {
  if (!UUID.test(id)) throw new ApiError(HttpStatus.NOT_FOUND, code);
  return id;
}

/** Kartoteki pracowników i dokumenty (Etap 2, krok 4). Patrz `employees.service.ts` dla izolacji firm. */
@Controller("employees")
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(employeeSchema, body);
    return this.employees.create(authOf(req).tenantId, input);
  }

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.employees.list(authOf(req).tenantId);
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.employees.get(authOf(req).tenantId, pathId(id, "employees.not_found"));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(employeeSchema, body);
    return this.employees.update(authOf(req).tenantId, pathId(id, "employees.not_found"), input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.employees.remove(authOf(req).tenantId, pathId(id, "employees.not_found"));
  }

  @Post(":id/documents")
  addDocument(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(employeeDocumentSchema, body);
    return this.employees.addDocument(
      authOf(req).tenantId,
      pathId(id, "employees.not_found"),
      input,
    );
  }

  @Patch(":id/documents/:docId")
  updateDocument(
    @Param("id") id: string,
    @Param("docId") docId: string,
    @Body() body: unknown,
    @Req() req: AuthedRequest,
  ) {
    const input = parse(employeeDocumentSchema, body);
    return this.employees.updateDocument(
      authOf(req).tenantId,
      pathId(id, "employees.not_found"),
      pathId(docId, "employees.document_not_found"),
      input,
    );
  }

  @Delete(":id/documents/:docId")
  @HttpCode(HttpStatus.NO_CONTENT)
  removeDocument(
    @Param("id") id: string,
    @Param("docId") docId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.employees.removeDocument(
      authOf(req).tenantId,
      pathId(id, "employees.not_found"),
      pathId(docId, "employees.document_not_found"),
    );
  }
}
