import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import {
  INVOICE_STATUSES,
  invoiceDraftCreateSchema,
  invoiceDraftUpdateSchema,
} from "@cleanflow/shared";
import { z } from "zod";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { authOf, parse, pathId } from "../auth/http.js";
import { Roles } from "../auth/roles.decorator.js";
import { InvoicesService } from "./invoices.service.js";

/** Filtry listy: `?status=draft|issued&clientId=<uuid>&limit=1..200` (domyślnie 100). */
const listQuerySchema = z.object({
  status: z.enum(INVOICE_STATUSES, { error: "status_invalid" }).optional(),
  clientId: z.uuid({ error: "client_id_invalid" }).optional(),
  limit: z.coerce
    .number({ error: "limit_invalid" })
    .int({ error: "limit_invalid" })
    .min(1, { error: "limit_invalid" })
    .max(200, { error: "limit_invalid" })
    .optional(),
});

/**
 * Faktury (Etap 3, krok 11c-2a): szkice. Dostęp: właściciel, kierownik i księgowa.
 * Wystawianie (tylko właściciel i księgowa) dojdzie w kroku 11c-2b.
 */
@Controller("invoices")
@Roles("owner", "manager", "accountant")
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.invoices.create(authOf(req).tenantId, parse(invoiceDraftCreateSchema, body));
  }

  @Get()
  list(@Req() req: AuthedRequest) {
    const q = parse(listQuerySchema, req.query);
    return this.invoices.list(authOf(req).tenantId, {
      status: q.status,
      clientId: q.clientId,
      limit: q.limit ?? 100,
    });
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.invoices.get(authOf(req).tenantId, pathId(id, "invoices.not_found"));
  }

  @Put(":id")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(invoiceDraftUpdateSchema, body);
    return this.invoices.update(authOf(req).tenantId, pathId(id, "invoices.not_found"), input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.invoices.remove(authOf(req).tenantId, pathId(id, "invoices.not_found"));
  }
}
