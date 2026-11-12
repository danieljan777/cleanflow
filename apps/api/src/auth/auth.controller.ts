import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import {
  changePasswordSchema,
  fieldErrors,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  switchTenantSchema,
} from "@cleanflow/shared";
import type { Response } from "express";
import type { z } from "zod";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import type { AuthContext, AuthedRequest } from "./auth.guard.js";
import { AuthService, type SessionView } from "./auth.service.js";
import { sessionCookieName, sessionCookieOptions } from "./cookies.js";
import { ApiError, TooManyAttemptsError } from "./errors.js";
import { Public } from "./public.decorator.js";

function parse<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", fieldErrors(r.error));
  }
  return r.data;
}

/** Kontekst sesji ustawia AuthGuard; brak = błąd konfiguracji (endpoint oznaczony @Public). */
function authOf(req: AuthedRequest): AuthContext {
  if (!req.auth) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");
  return req.auth;
}

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private setCookie(res: Response, token: string) {
    res.cookie(sessionCookieName(this.config), token, sessionCookieOptions(this.config));
  }

  /** Limit prób → 429 z nagłówkiem Retry-After. */
  private async withRetryAfter<T>(res: Response, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof TooManyAttemptsError) res.setHeader("Retry-After", String(e.retryAfterS));
      throw e;
    }
  }

  @Public()
  @Post("register")
  async register(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    const input = parse(registerSchema, body);
    const { token, view } = await this.withRetryAfter(res, () =>
      this.auth.register(input, req.ip ?? "unknown"),
    );
    this.setCookie(res, token);
    return view;
  }

  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    const input = parse(loginSchema, body);
    const { token, view } = await this.withRetryAfter(res, () =>
      this.auth.login(input, req.ip ?? "unknown"),
    );
    this.setCookie(res, token);
    return view;
  }

  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(authOf(req).token);
    this.clearCookie(res);
  }

  /** Wylogowanie ze wszystkich urządzeń (np. zgubiony telefon). */
  @Post("logout-all")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutAll(authOf(req).userId);
    this.clearCookie(res);
  }

  private clearCookie(res: Response) {
    const opts = { ...sessionCookieOptions(this.config), maxAge: undefined };
    res.clearCookie(sessionCookieName(this.config), opts);
  }

  /** Zawsze 202 – nie zdradza, czy konto istnieje. */
  @Public()
  @Post("password/forgot")
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const input = parse(forgotPasswordSchema, body);
    await this.withRetryAfter(res, () => this.auth.forgotPassword(input, req.ip ?? "unknown"));
  }

  @Public()
  @Post("password/reset")
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const input = parse(resetPasswordSchema, body);
    await this.withRetryAfter(res, () => this.auth.resetPassword(input, req.ip ?? "unknown"));
  }

  /** Zmiana hasła: inne urządzenia wylogowane, bieżące dostaje nowy token w ciasteczku. */
  @Post("password/change")
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const input = parse(changePasswordSchema, body);
    const { token } = await this.withRetryAfter(res, () =>
      this.auth.changePassword(authOf(req), input),
    );
    this.setCookie(res, token);
  }

  @Get("me")
  me(@Req() req: AuthedRequest): Promise<SessionView> {
    const a = authOf(req);
    return this.auth.view(a.userId, a.tenantId);
  }

  @Post("switch-tenant")
  @HttpCode(HttpStatus.OK)
  switchTenant(@Body() body: unknown, @Req() req: AuthedRequest): Promise<SessionView> {
    const { tenantId } = parse(switchTenantSchema, body);
    const a = authOf(req);
    return this.auth.switchTenant(a.token, a.userId, tenantId);
  }
}
