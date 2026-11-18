import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req, Res } from "@nestjs/common";
import { mfaCodeSchema, mfaDisableSchema } from "@cleanflow/shared";
import type { Response } from "express";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { AllowWithoutMfa } from "./allow-without-mfa.decorator.js";
import type { AuthedRequest } from "./auth.guard.js";
import { AuthService, type SessionView } from "./auth.service.js";
import { DatabaseService } from "../infra/database.service.js";
import {
  clearOptions,
  mfaCookieName,
  mfaCookieOptions,
  readCookie,
  sessionCookieName,
  sessionCookieOptions,
} from "./cookies.js";
import { ApiError } from "./errors.js";
import { assertNotDemoTenant } from "./demo-lock.js";
import { authOf, parse, withRetryAfter } from "./http.js";
import { MfaService } from "./mfa.service.js";
import { Public } from "./public.decorator.js";

/** Konfiguracja 2FA zalogowanej osoby oraz drugi etap logowania (`verify`). */
@Controller("auth/mfa")
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly auth: AuthService,
    private readonly db: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Drugi etap logowania: kod z aplikacji lub zapasowy → pełna sesja. */
  @Public()
  @Post("verify")
  @HttpCode(HttpStatus.OK)
  async verify(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    const { code } = parse(mfaCodeSchema, body);
    const challenge = readCookie(req.headers.cookie, mfaCookieName(this.config));
    if (!challenge) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.mfa_challenge_expired");
    const { token, view } = await withRetryAfter(res, () =>
      this.auth.completeMfaLogin(challenge, code),
    );
    res.clearCookie(mfaCookieName(this.config), clearOptions(mfaCookieOptions(this.config)));
    res.cookie(sessionCookieName(this.config), token, sessionCookieOptions(this.config));
    return view;
  }

  @AllowWithoutMfa()
  @Post("setup")
  @HttpCode(HttpStatus.OK)
  async setup(@Req() req: AuthedRequest): Promise<{ otpauthUri: string; secret: string }> {
    const a = authOf(req);
    const view = await this.auth.view(a.userId, a.tenantId);
    return this.mfa.setup(a.userId, view.user.email);
  }

  @AllowWithoutMfa()
  @Post("enable")
  @HttpCode(HttpStatus.OK)
  async enable(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ recoveryCodes: string[] }> {
    const { code } = parse(mfaCodeSchema, body);
    const a = authOf(req);
    await assertNotDemoTenant(this.db, a.tenantId);
    const recoveryCodes = await withRetryAfter(res, () => this.mfa.enable(a.userId, code));
    return { recoveryCodes };
  }

  @Post("disable")
  @HttpCode(HttpStatus.NO_CONTENT)
  async disable(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { password, code } = parse(mfaDisableSchema, body);
    const a = authOf(req);
    await assertNotDemoTenant(this.db, a.tenantId);
    await withRetryAfter(res, async () => {
      await this.auth.verifyCurrentPassword(a, password);
      await this.mfa.disable(a.userId, code);
    });
  }

  @Post("recovery-codes")
  @HttpCode(HttpStatus.OK)
  async recoveryCodes(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ recoveryCodes: string[] }> {
    const { code } = parse(mfaCodeSchema, body);
    const recoveryCodes = await withRetryAfter(res, () =>
      this.mfa.regenerateRecoveryCodes(authOf(req).userId, code),
    );
    return { recoveryCodes };
  }
}
