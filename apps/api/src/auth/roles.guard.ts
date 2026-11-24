import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Role } from "@cleanflow/db";
import type { AuthedRequest } from "./auth.guard.js";
import { ApiError } from "./errors.js";
import { ROLES_KEY } from "./roles.decorator.js";

/**
 * Globalny guard, uruchamiany PO `AuthGuard` (ten ustawia `req.auth` z aktualnej roli w bazie, więc zmiana
 * roli działa od razu). Endpoint bez `@Roles` przepuszcza każdego. Z `@Roles` wymaga jednej z podanych ról:
 * inna rola to 403 `auth.forbidden`, a brak sesji (nie powinien się zdarzyć po AuthGuard) to 401, nigdy
 * domyślny dostęp.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<readonly Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles) return true;

    const auth = context.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");
    if (!roles.some((role) => role === auth.role)) {
      throw new ApiError(HttpStatus.FORBIDDEN, "auth.forbidden");
    }
    return true;
  }
}
