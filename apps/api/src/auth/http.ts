import { HttpStatus } from "@nestjs/common";
import { fieldErrors } from "@cleanflow/shared";
import type { Response } from "express";
import type { z } from "zod";
import type { AuthContext, AuthedRequest } from "./auth.guard.js";
import { ApiError, TooManyAttemptsError } from "./errors.js";

/** Walidacja treści żądania schematem zod → 400 `validation.failed` z kodami pól. */
export function parse<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", fieldErrors(r.error));
  }
  return r.data;
}

/** Kontekst sesji ustawia AuthGuard; brak = błąd konfiguracji (endpoint oznaczony @Public). */
export function authOf(req: AuthedRequest): AuthContext {
  if (!req.auth) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");
  return req.auth;
}

/** Limit prób → 429 z nagłówkiem Retry-After. */
export async function withRetryAfter<T>(res: Response, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof TooManyAttemptsError) res.setHeader("Retry-After", String(e.retryAfterS));
    throw e;
  }
}
