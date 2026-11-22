import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * Błąd API z kodem do tłumaczenia po stronie frontendu.
 * Treść odpowiedzi: `{ "code": "auth.invalid_credentials", "fields"?: { "email": "email_invalid" } }`.
 */
export class ApiError extends HttpException {
  constructor(status: HttpStatus, code: string, fields?: Record<string, string>) {
    super(fields ? { code, fields } : { code }, status);
  }
}

/** 429 z informacją, za ile sekund można spróbować ponownie (nagłówek Retry-After). */
export class RateLimitedError extends ApiError {
  constructor(
    code: string,
    readonly retryAfterS: number,
  ) {
    super(HttpStatus.TOO_MANY_REQUESTS, code);
  }
}

export class TooManyAttemptsError extends RateLimitedError {
  constructor(retryAfterS: number) {
    super("auth.too_many_attempts", retryAfterS);
  }
}
