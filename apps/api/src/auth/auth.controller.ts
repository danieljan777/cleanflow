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
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  switchTenantSchema,
} from "@cleanflow/shared";
import type { Response } from "express";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import type { AuthedRequest } from "./auth.guard.js";
import { AuthService, type SessionView } from "./auth.service.js";
import { DatabaseService } from "../infra/database.service.js";
import { AllowWithoutMfa } from "./allow-without-mfa.decorator.js";
import {
  clearOptions,
  mfaCookieName,
  mfaCookieOptions,
  sessionCookieName,
  sessionCookieOptions,
} from "./cookies.js";
import { assertNotDemoTenant } from "./demo-lock.js";
import { authOf, parse, withRetryAfter } from "./http.js";
import { Public } from "./public.decorator.js";

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private setCookie(res: Response, token: string) {
    res.cookie(sessionCookieName(this.config), token, sessionCookieOptions(this.config));
  }

  @Public()
  @Post("register")
  async register(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    const input = parse(registerSchema, body);
    const { token, view } = await withRetryAfter(res, () =>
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
  ): Promise<SessionView | { mfaRequired: true }> {
    const input = parse(loginSchema, body);
    const result = await withRetryAfter(res, () => this.auth.login(input, req.ip ?? "unknown"));
    if (result.kind === "mfa") {
      // Hasło poprawne, ale BEZ sesji – tylko krótkotrwałe ciasteczko etapu pośredniego.
      res.cookie(mfaCookieName(this.config), result.challenge, mfaCookieOptions(this.config));
      return { mfaRequired: true };
    }
    this.setCookie(res, result.token);
    return result.view;
  }

  @AllowWithoutMfa()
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
  @AllowWithoutMfa()
  @Post("logout-all")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const a = authOf(req);
    await assertNotDemoTenant(this.db, a.tenantId);
    await this.auth.logoutAll(a.userId);
    this.clearCookie(res);
  }

  private clearCookie(res: Response) {
    res.clearCookie(
      sessionCookieName(this.config),
      clearOptions(sessionCookieOptions(this.config)),
    );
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
    await withRetryAfter(res, () => this.auth.forgotPassword(input, req.ip ?? "unknown"));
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
    await withRetryAfter(res, () => this.auth.resetPassword(input, req.ip ?? "unknown"));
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
    const a = authOf(req);
    await assertNotDemoTenant(this.db, a.tenantId);
    const { token } = await withRetryAfter(res, () => this.auth.changePassword(a, input));
    this.setCookie(res, token);
  }

  @AllowWithoutMfa()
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
