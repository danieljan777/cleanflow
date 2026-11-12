import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { ApiError } from "./errors.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Ochrona przed CSRF (drugi poziom obok SameSite=Lax): żądanie zmieniające dane musi mieć
 * nagłówek `Origin` z listy WEB_ORIGINS. Brak nagłówka też jest odrzucany – przeglądarki
 * wysyłają go przy każdym POST, a klienci spoza przeglądarki mogą go ustawić sami.
 * Działa także dla endpointów publicznych (logowanie z obcej strony = login CSRF).
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: ReadonlySet<string>;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.allowed = new Set(config.WEB_ORIGINS.map((o) => new URL(o).origin));
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;
    const origin = req.headers.origin;
    if (origin && this.allowed.has(origin)) return true;
    throw new ApiError(HttpStatus.FORBIDDEN, "auth.invalid_origin");
  }
}
