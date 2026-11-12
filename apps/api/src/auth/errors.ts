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

export class TooManyAttemptsError extends ApiError {
  constructor(readonly retryAfterS: number) {
    super(HttpStatus.TOO_MANY_REQUESTS, "auth.too_many_attempts");
  }
}
