import { HttpStatus } from "@nestjs/common";
import { fieldErrors } from "@cleanflow/shared";
import type { Response } from "express";
import type { z } from "zod";
import type { AuthContext, AuthedRequest } from "./auth.guard.js";
import { ApiError, RateLimitedError } from "./errors.js";

/** Walidacja treści żądania schematem zod → 400 `validation.failed` z kodami pól. */
export function parse<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new ApiError(HttpStatus.BAD_REQUEST, "validation.failed", fieldErrors(r.error));
  }
  return r.data;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parametr ścieżki w złym formacie = „nie istnieje” z punktu widzenia wywołującego (404 z podanym kodem). */
export function pathId(id: string, code: string): string {
  if (!UUID.test(id)) throw new ApiError(HttpStatus.NOT_FOUND, code);
  return id;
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
    if (e instanceof RateLimitedError) res.setHeader("Retry-After", String(e.retryAfterS));
    throw e;
  }
}
