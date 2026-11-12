import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { mfaCodeSchema, mfaDisableSchema } from "@cleanflow/shared";
import type { Response } from "express";
import type { AuthedRequest } from "./auth.guard.js";
import { AuthService } from "./auth.service.js";
import { authOf, parse, withRetryAfter } from "./http.js";
import { MfaService } from "./mfa.service.js";

/** Konfiguracja 2FA zalogowanej osoby. Drugi etap logowania – krok 7c-2b. */
@Controller("auth/mfa")
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly auth: AuthService,
  ) {}

  @Post("setup")
  @HttpCode(HttpStatus.OK)
  async setup(@Req() req: AuthedRequest): Promise<{ otpauthUri: string; secret: string }> {
    const a = authOf(req);
    const view = await this.auth.view(a.userId, a.tenantId);
    return this.mfa.setup(a.userId, view.user.email);
  }

  @Post("enable")
  @HttpCode(HttpStatus.OK)
  async enable(
    @Body() body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ recoveryCodes: string[] }> {
    const { code } = parse(mfaCodeSchema, body);
    const recoveryCodes = await withRetryAfter(res, () =>
      this.mfa.enable(authOf(req).userId, code),
    );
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
