/**
 * Wywołania API z przeglądarki – zawsze przez `/api/*` tej samej aplikacji (ciasteczka sesji
 * i nagłówek Origin dokłada przeglądarka sama). Zwraca wynik zamiast rzucać wyjątek, żeby
 * formularze obsługiwały błędy jawnie.
 */
export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      /** Kod błędu z API (np. "auth.invalid_credentials") albo "network"/"unknown". */
      code: string;
      fields: Record<string, string>;
      /** Sekundy do ponownej próby (429). */
      retryAfterS: number | null;
    };

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function apiCall<T = unknown>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, code: "network", fields: {}, retryAfterS: null };
  }

  const json = parseJson(await res.text());

  if (res.ok) return { ok: true, status: res.status, data: json as T };

  const err = (json ?? {}) as { code?: unknown; fields?: unknown };
  const retry = Number(res.headers.get("Retry-After"));
  return {
    ok: false,
    status: res.status,
    code: typeof err.code === "string" ? err.code : "unknown",
    fields:
      err.fields && typeof err.fields === "object" ? (err.fields as Record<string, string>) : {},
    retryAfterS: Number.isFinite(retry) && retry > 0 ? retry : null,
  };
}

export const apiGet = <T = unknown>(path: string) => apiCall<T>("GET", path);
export const apiPost = <T = unknown>(path: string, body: unknown = {}) =>
  apiCall<T>("POST", path, body);
export const apiPatch = <T = unknown>(path: string, body: unknown = {}) =>
  apiCall<T>("PATCH", path, body);
export const apiDelete = <T = unknown>(path: string) => apiCall<T>("DELETE", path);
