import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { KENNUNG_FORM, runWithRequestContext } from '../services/request-context.js';

// Augment Express Request
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Per-request correlation id — echoed as `X-Request-Id` and quoted in error bodies. */
      requestId?: string;
    }
  }
}

const HEADER = 'x-request-id';
/**
 * A client-supplied id is only trusted as a log key if it looks like one (no log forging) — the same
 * shape a run mints for itself and Core accepts (ADR 0466, Core ADR-021).
 */
const SAFE_ID = KENNUNG_FORM;

/** Reuse a well-formed inbound id, otherwise mint a fresh UUID. Pure — no I/O, easy to test. */
export function resolveRequestId(incoming: unknown): string {
  return typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * Correlation-id middleware (ADR 0061): gives every request a stable id — reusing a well-formed
 * inbound `X-Request-Id`, else a fresh UUID — echoes it in the response header and exposes it on
 * the request so the error handler can quote it. This is the thread that lets a user's "it broke"
 * be tied to a server log line; the session-diagnostics panel surfaces the id for support.
 */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const id = resolveRequestId(req.header(HEADER));
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  // And into the request **context** (ADR 0144): from there the writers of runs, events
  // and AI calls fetch it, without it having to travel through their signatures.
  runWithRequestContext({ requestId: id }, () => next());
}
