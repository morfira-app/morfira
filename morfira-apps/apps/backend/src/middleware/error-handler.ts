import type { Request, Response, NextFunction } from 'express';
import type { ApiError } from '@morfira/types';
import { maskSecretPaths } from '@morfira/builder-shared';
import { logger } from '../logger.js';
import { recordDiagnosticError } from '../services/diagnostics/error-buffer.js';
import {
  isProtectionError,
  isTransitionError,
  protectionIssues,
  transitionIssues,
} from '../services/records/protection-error.js';
import type { ErrorCode } from './error-codes.js';

export type { ErrorCode } from './error-codes.js';

export class AppError extends Error {
  /** Translation key of the frontend for this message (ADR 0591) — see `withMessageKey`. */
  messageKey?: string;
  messageParams?: Record<string, string | number>;

  constructor(
    public readonly statusCode: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }

  /**
   * The message as a key of the frontend's language files (`serverErrors.<area>.<name>`) with its values
   * (ADR 0591). `message` stays English for agents, logs and tests; the UI shows the key in the person's
   * language. Values are raw (names, counts) — no sentences, no formatted dates.
   */
  withMessageKey(key: string, params?: Record<string, string | number>): this {
    this.messageKey = key;
    if (params) this.messageParams = params;
    return this;
  }
}

/** The translation fields of an error body — only those that are set. */
function textOf(err: AppError): Pick<ApiError, 'messageKey' | 'messageParams'> {
  return {
    ...(err.messageKey ? { messageKey: err.messageKey } : {}),
    ...(err.messageParams ? { messageParams: err.messageParams } : {}),
  };
}

/**
 * 409 “Name already taken” (existing-data finding B2, addendum). `details.reason: 'taken'` tells
 * this conflict apart from the save conflict (`reason: 'stale'`, `assertNotStale`) — for it the UI
 * shows “„x“ ist schon vergeben.” (“x” is already taken) instead of “changed by someone else” plus
 * an English raw message.
 */
export function nameVergeben(message: string, name: string): AppError {
  return new AppError(409, 'CONFLICT', message, { reason: 'taken', name });
}

export function notFoundHandler(req: Request, res: Response): void {
  const body: ApiError = { code: 'NOT_FOUND', message: 'Route not found', ...idOf(req) };
  res.status(404).json(body);
}

/** The request's correlation id (ADR 0061), spread into an error body only when present. */
function idOf(req: Request): { requestId?: string } {
  return req.requestId ? { requestId: req.requestId } : {};
}

/**
 * What a non-admin sees instead of the plain text of a failed OAuth2 token fetch (ADR 0435,
 * like ADR 0112: the kind, not the reason). The plain text names the host of the token address and
 * the error description of the authorization server — information about the setup, which the admin
 * is entitled to.
 */
export const OAUTH2_NICHT_ADMIN_MELDUNG =
  'The data source could not sign in (OAuth2 token request failed) — an administrator can see the reason with the connection test.';

/**
 * A failed token fetch (`OAuth2TokenError`) recognized by its name: the class inherits from `AppError`
 * and therefore must not be imported here (circular import on load).
 */
function istOAuth2TokenFehler(err: unknown): boolean {
  return err instanceof AppError && err.name === 'OAuth2TokenError';
}

/** A 4xx error of the body parser (`http-errors`, `expose: true`) — without a known `type`. */
function istKoerperClientFehler(err: unknown): boolean {
  if (!err || typeof err !== 'object' || err instanceof AppError) return false;
  const e = err as { status?: unknown; expose?: unknown };
  return e.expose === true && e.status === 400;
}

export function errorHandler(
  errIn: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const id = idOf(req);
  // Every route through which a connector is addressed (images, attachments, notebook, paging …)
  // passes a token error on to a non-admin only as a kind — one place for all.
  const err =
    istOAuth2TokenFehler(errIn) && !req.auth?.isAdmin
      ? new AppError(502, 'CONNECTOR_ERROR', OAUTH2_NICHT_ADMIN_MELDUNG)
      : errIn;
  if (err instanceof AppError) {
    const body: ApiError = {
      code: err.code,
      message: err.message,
      ...textOf(err),
      details: err.details,
      ...id,
    };
    res.status(err.statusCode).json(body);
    return;
  }

  // Body-parser (express.json) errors are client faults, not server faults — return a clean 4xx
  // instead of a generic 500 (an oversized body must not look like a crash).
  if (err && typeof err === 'object' && 'type' in err) {
    const type = (err as { type?: string }).type;
    if (type === 'entity.too.large') {
      res.status(413).json({ code: 'TOO_LARGE', message: 'Request body too large', ...id });
      return;
    }
    if (type === 'entity.parse.failed') {
      res.status(400).json({ code: 'BAD_REQUEST', message: 'Malformed request body', ...id });
      return;
    }
    // An encoding or charset that the parser does not know (e.g. `Content-Encoding:
    // x-unbekannt` on a webhook) is a statement by the sender — not a server error with a stack in
    // the log (ADR 0441, addendum K4).
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
      const message =
        type === 'charset.unsupported' ? 'Unsupported charset' : 'Unsupported content encoding';
      res.status(415).json({ code: 'UNSUPPORTED_MEDIA_TYPE', message, ...id });
      return;
    }
  }
  // A body that cannot be unpacked (broken gzip) comes from the parser as a client error
  // without `type` (`http-errors` with `expose` and 4xx) — likewise not a server error (ADR 0441).
  if (istKoerperClientFehler(err)) {
    res.status(400).json({ code: 'BAD_REQUEST', message: 'Malformed request body', ...id });
    return;
  }

  // Locked/to be retained (ADR 0320): the protection trigger stands behind every write path — also
  // behind those that do not translate it themselves (console, delete app/file). Not a server error,
  // but information with field and deadline.
  if (isProtectionError(err)) {
    const body: ApiError = {
      code: 'RECORD_PROTECTED',
      message: err instanceof Error ? err.message : 'record is protected',
      details: { record: { issues: protectionIssues(err) } },
      ...id,
    };
    res.status(409).json(body);
    return;
  }
  // Status chain (ADR 0406): the trigger likewise stands behind every write path — a forbidden
  // transition from the console or an action query is information on the field, not a server error.
  if (isTransitionError(err)) {
    const body: ApiError = {
      code: 'RECORD_INVALID',
      message: err instanceof Error ? err.message : 'status change not allowed',
      details: { record: { issues: transitionIssues(err) } },
      ...id,
    };
    res.status(400).json(body);
    return;
  }
  // The same when the DDL service counted beforehand (emptying, dropping a table, DDL script,
  // version return): finding `protected_rows` with a count. Recognized by name, not via `instanceof` —
  // the error handling should not import the record store.
  const issues = (err as { issues?: unknown } | null)?.issues;
  if (
    err instanceof Error &&
    err.name === 'RecordValidationError' &&
    Array.isArray(issues) &&
    issues.some((i) => (i as { code?: unknown } | null)?.code === 'protected_rows')
  ) {
    const body: ApiError = {
      code: 'RECORD_PROTECTED',
      message: err.message,
      details: { record: { issues } },
      ...id,
    };
    res.status(409).json(body);
    return;
  }

  // **With** the request ID (B4): it was available in the same function and still appeared in no
  // log line — the 500 in the log was thus not the same one the user reported.
  // The path **masked** (ADR 0184): every 500 ends up here — also that of a webhook run whose
  // path is the token itself (`/api/hooks/<token>`). Log and error buffer do mask on their own
  // too; the place that reads the raw path still does not pass it on raw.
  const route = maskSecretPaths(req.originalUrl.split('?')[0] ?? '');
  logger.error({ err, requestId: req.requestId, method: req.method, route }, 'unhandled error');
  // Into the error buffer (ADR 0144): a 500 that only appears on stdout has, in production, as good
  // as not happened. `void`, because the log must not hold up the response.
  void recordDiagnosticError({
    source: 'server',
    requestId: req.requestId ?? null,
    username: req.auth?.username ?? null,
    route,
    status: 500,
    code: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : String(err),
    stackHead: err instanceof Error ? stackKopf(err.stack) : null,
  });
  const body: ApiError = { code: 'INTERNAL_ERROR', message: 'Internal server error', ...id };
  res.status(500).json(body);
}

/**
 * The head of a stack — enough to recognize the place, too little to be a log.
 * (The client side has the same function in `lib/error-trace.ts`; they share the intent, not
 * the code — one reads `Error.stack` in the browser, the other in Node.)
 */
export function stackKopf(stack: string | undefined, zeilen = 3): string | null {
  if (!stack) return null;
  return (
    stack
      .split('\n')
      .slice(1, 1 + zeilen)
      .join(' | ') || null
  );
}
