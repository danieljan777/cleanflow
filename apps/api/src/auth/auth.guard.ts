import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { withTenant } from "@cleanflow/db";
import { sql } from "drizzle-orm";
import type { Request } from "express";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { DatabaseService } from "../infra/database.service.js";
import { readCookie, sessionCookieName } from "./cookies.js";
import { ApiError } from "./errors.js";
import { ALLOW_WITHOUT_MFA } from "./allow-without-mfa.decorator.js";
import { MfaService } from "./mfa.service.js";
import { IS_PUBLIC } from "./public.decorator.js";
import { SessionStore } from "./session.store.js";

export interface AuthContext {
  token: string;
  userId: string;
  tenantId: string;
  role: string;
}

export type AuthedRequest = Request & { auth?: AuthContext };

/**
 * Globalny guard: każdy endpoint bez @Public() wymaga ważnej sesji ORAZ aktualnego członkostwa
 * w aktywnej firmie. Członkostwo sprawdzamy przy każdym żądaniu (przez RLS, jako rola app) –
 * usunięcie pracownika z firmy natychmiast unieważnia jego sesję.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionStore,
    private readonly db: DatabaseService,
    private readonly mfa: MfaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = readCookie(req.headers.cookie, sessionCookieName(this.config));
    const session = token ? await this.sessions.get(token) : null;
    if (!token || !session) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");

    const role = await withTenant(this.db.db, session.tenantId, async (tx) => {
      const r = await tx.execute<{ role: string }>(
        sql`select role from memberships where user_id = ${session.userId}`,
      );
      return r.rows[0]?.role;
    });
    if (!role) {
      await this.sessions.destroy(token);
      throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");
    }

    // Wariant a: właścicielowi po terminie bez 2FA zostaje tylko konfiguracja 2FA i wylogowanie.
    const allowWithoutMfa = this.reflector.getAllAndOverride<boolean | undefined>(
      ALLOW_WITHOUT_MFA,
      [context.getHandler(), context.getClass()],
    );
    if (!allowWithoutMfa && (await this.mfa.status(session.userId)).blocked) {
      throw new ApiError(HttpStatus.FORBIDDEN, "auth.mfa_setup_required");
    }

    req.auth = { token, userId: session.userId, tenantId: session.tenantId, role };
    return true;
  }
}
