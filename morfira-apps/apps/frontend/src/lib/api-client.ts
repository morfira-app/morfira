import type { ApiError } from '@morfira/types';
import { useAuthStore } from '../stores/auth-store.js';
import { ansichtKopf } from '../stores/ansicht-store.js';
import { useDiagnosticsStore } from '../stores/diagnostics-store.js';
import { noteTrace } from '../stores/page-trace.js';
import i18n from './i18n.js';

/**
 * The path without IDs and without query — as the trace's `ref`, so that similar calls
 * collapse and the filter “this endpoint” finds something. Kept pure so that the
 * normalization is tested.
 */
export function pfadMuster(path: string): string {
  const ohneQuery = path.split('?')[0] ?? path;
  return ohneQuery
    .split('/')
    .map((teil) => (/^\d+$/.test(teil) ? ':id' : teil))
    .join('/');
}

/** The message in the person's language if the server named a known key, else the server's text. */
function localizedMessage(error: ApiError): string {
  if (error.messageKey && i18n.exists(error.messageKey)) {
    return i18n.t(error.messageKey, error.messageParams ?? {});
  }
  return error.message;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly details?: unknown;
  /**
   * HTTP status and correlation id (ADR 0061) travel along because a UI needs them to turn
   * the error into a **statement**: `message` alone is, for a 500, the bare
   * “Internal server error” — without the status the UI cannot distinguish between “you need to change something” and
   * “something is broken here”, and without the id it cannot name the incident.
   * Both are evaluated in `api-error-text.ts`.
   */
  readonly status: number;
  readonly requestId?: string;
  /**
   * The server's message as sent — English and stable (ADR 0591). `message` is the same message in the
   * person's language when the server named a key (`messageKey`) that the language files know; every
   * place that shows `err.message` thereby shows it translated.
   */
  readonly serverMessage: string;
  readonly messageKey?: string;
  readonly messageParams?: Record<string, string | number>;

  constructor(error: ApiError, status = 0) {
    super(localizedMessage(error));
    this.name = 'ApiClientError';
    this.serverMessage = error.message;
    if (error.messageKey) this.messageKey = error.messageKey;
    if (error.messageParams) this.messageParams = error.messageParams;
    this.code = error.code;
    this.details = error.details;
    this.status = status;
    if (error.requestId) this.requestId = error.requestId;
  }
}

/**
 * The shared part of every request: auth header, language, correlation id, 401 handling and
 * error normalization. `apiFetch` and `apiFetchBlob` differ **only** in how they read the
 * body — that is why everything before it lives here and not twice.
 */
async function requestRaw(path: string, options: RequestInit = {}): Promise<Response> {
  const token = useAuthStore.getState().token;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept-Language': i18n.language,
    // “View as role” (ADR 0334): the server then computes with the role and writes nothing.
    ...ansichtKopf(),
    ...(options.headers as Record<string, string> | undefined),
  };

  if (token) headers['Authorization'] = `Bearer ${token}`;

  // The duration of every call (ADR 0141): it was measured nowhere — neither here nor in the
  // `/resolve` round trip. “Why does this take so long?” was a question without a number.
  const begonnen = performance.now();
  const methode = String(options.method ?? 'GET');
  let response: Response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch (err) {
    // Network error: no status, no request ID — exactly the case in which a trace matters.
    noteTrace({
      kind: 'api',
      ref: pfadMuster(path),
      detail: `${methode} ${path} — ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Math.round(performance.now() - begonnen),
      status: 'error',
    });
    throw err;
  }

  // Record the correlation id of every response for the session-diagnostics panel (ADR 0061).
  const responseRequestId = response.headers?.get('X-Request-Id') ?? null;
  useDiagnosticsStore.getState().noteRequestId(responseRequestId);
  noteTrace({
    kind: 'api',
    ref: pfadMuster(path),
    detail: `${methode} ${path} → ${response.status}`,
    durationMs: Math.round(performance.now() - begonnen),
    status: response.ok ? 'ok' : 'error',
    ...(responseRequestId ? { requestId: responseRequestId } : {}),
  });

  if (response.status === 401) {
    // **Not on the public surface** (C1): there “not logged in” is the normal case, not an
    // expired access. The page incidentally called two authenticated endpoints
    // (`/api/apps/element-types`, `.../ui-rules` — the latter travels with the page load since
    // ADR 0178); their 401 threw the anonymous visitor onto the login page until now — the
    // public view was thus unusable for its only purpose.
    // Found while wiring up the appearance (ADR 0094).
    //
    // Otherwise log out completely (ADR 0171) — not just forget the token: `logout` also empties the
    // query cache, stops the notification stream and reloads the login page. No
    // revoke call, the server has just rejected the token itself.
    const oeffentlich = window.location.pathname.startsWith('/public/');
    // The token was replaced while the request was in flight (password change, ADR 0280: the
    // server revokes all old sessions and issues a new token). Then the
    // session has not expired but moved on — retry once with the new token
    // instead of logging the user out. Once: the retry carries the current token, its 401 is
    // a real one.
    const aktuell = useAuthStore.getState().token;
    if (!oeffentlich && token && aktuell && aktuell !== token) {
      return requestRaw(path, options);
    }
    if (!oeffentlich) {
      void useAuthStore.getState().logout({ revoke: false });
    }
    throw new ApiClientError({ code: 'UNAUTHORIZED', message: 'Session expired' }, 401);
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const error: ApiError =
      body?.['code'] != null
        ? (body as unknown as ApiError)
        : { code: 'HTTP_ERROR', message: `HTTP ${response.status}` };
    // The response header carries the id even when the body is none (proxy error, 413 from
    // the middleware) — otherwise the UI would stand without a clue in precisely the worst case.
    if (!error.requestId && responseRequestId) error.requestId = responseRequestId;
    useDiagnosticsStore.getState().noteError({
      at: new Date().toISOString(),
      code: error.code,
      message: error.message,
      requestId: error.requestId ?? responseRequestId,
    });
    throw new ApiClientError(error, response.status);
  }

  return response;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await requestRaw(path, options);
  // 204: the server did what was asked and sends no body (usual after a
  // delete). `json()` failed on it — the UI reported an error although it was deleted,
  // and showed the old state because the reload afterwards did not happen.
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

/**
 * Bytes instead of JSON — for images and files that cannot be loaded as `<img src>`.
 *
 * An `<img src>` cannot send an `Authorization` header (bearer-only, so that auth has no
 * CSRF vector). Whoever wants to show protected bytes therefore fetches them here and makes an
 * object URL out of them. Deliberately runs through the same chain as every other request: a
 * raw `fetch()` in a component bypasses auth header, 401 handling and diagnostics.
 */
async function apiFetchBlob(path: string): Promise<Blob> {
  const response = await requestRaw(path, { headers: { 'Content-Type': '' } });
  return response.blob();
}

/**
 * Bytes as the response to a **sent** request — for products that arise from what is currently
 * displayed (spreadsheet export). Runs through the same chain as every other
 * request: auth header, 401 handling and diagnostics should take effect here too.
 */
async function apiPostBlob(path: string, body: unknown): Promise<Blob> {
  const response = await requestRaw(path, { method: 'POST', body: JSON.stringify(body) });
  return response.blob();
}

/**
 * Bytes plus response headers for a sent request, abortable — for reading aloud (ADR 0575): the
 * audio comes as MP3, the number of parts is in the header `X-Vorlesen-Teile`.
 */
async function apiPostBlobMitKopf(
  path: string,
  body: unknown,
  signal?: AbortSignal
): Promise<{ blob: Blob; headers: Headers }> {
  const response = await requestRaw(path, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  return { blob: await response.blob(), headers: response.headers };
}

/**
 * A file that the server **generates** (database export): bytes
 * plus the file name from `Content-Disposition` — only the server knows it (timestamp, object name).
 * Errors before the first byte come through `requestRaw` as normal JSON errors.
 */
async function apiPostDownload(
  path: string,
  body: unknown
): Promise<{ blob: Blob; filename: string | null }> {
  const response = await requestRaw(path, { method: 'POST', body: JSON.stringify(body) });
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
  return { blob: await response.blob(), filename };
}

/**
 * Fetch a stored file — bytes plus the file name from `Content-Disposition` (ADR 0320: the
 * link guard loads retained files this way, with a token).
 */
async function apiGetDownload(path: string): Promise<{ blob: Blob; filename: string | null }> {
  const response = await requestRaw(path, { headers: { 'Content-Type': '' } });
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
  return { blob: await response.blob(), filename };
}

/**
 * Send a file as **raw bytes** (MIME in `Content-Type`) — for endpoints that take no
 * forms but the body itself (attachment to a note, ADR 0226). Through the same chain
 * as every request: auth header, 401 handling, diagnostics.
 */
async function apiPostFile<T>(path: string, file: Blob, signal?: AbortSignal): Promise<T> {
  const response = await requestRaw(path, {
    method: 'POST',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    ...(signal ? { signal } : {}),
  });
  return response.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string): Promise<T> => apiFetch<T>(path),
  /** `signal` aborts the request (the server sees the closed connection). */
  postFile: <T>(path: string, file: Blob, signal?: AbortSignal): Promise<T> =>
    apiPostFile<T>(path, file, signal),
  getBlob: (path: string): Promise<Blob> => apiFetchBlob(path),
  getDownload: (path: string): Promise<{ blob: Blob; filename: string | null }> =>
    apiGetDownload(path),
  postBlob: (path: string, body: unknown): Promise<Blob> => apiPostBlob(path, body),
  postBlobMitKopf: (
    path: string,
    body: unknown,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; headers: Headers }> => apiPostBlobMitKopf(path, body, signal),
  postDownload: (path: string, body: unknown): Promise<{ blob: Blob; filename: string | null }> =>
    apiPostDownload(path, body),
  post: <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> =>
    apiFetch<T>(path, {
      method: 'POST',
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    }),
  put: <T>(path: string, body: unknown): Promise<T> =>
    apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown): Promise<T> =>
    apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string): Promise<T> => apiFetch<T>(path, { method: 'DELETE' }),
};
