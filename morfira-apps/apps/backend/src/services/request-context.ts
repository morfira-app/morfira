import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * The **thread** of a request, without threading it through twenty signatures (ADR 0144).
 *
 * The request ID from ADR 0061 ended in the browser: it was in the response header and in no
 * log line, in no table, and it did not travel on. Passing it to every writer
 * would mean extending `runAction`, the workflow engine, the event log and the
 * AI runs by a parameter that none of them needs functionally — and with the
 * next caller it would be forgotten again.
 *
 * `AsyncLocalStorage` holds it ready for the duration of the request instead. That is exactly the
 * case it was made for: a value that belongs to the *context* and not to the argument.
 *
 * **Outside a request it is empty** — intake, startup, operations jobs write without an ID. With
 * one exception (ADR 0466): **a run always has an ID.** A workflow from the schedule, a
 * poll on a timer, an action without a request gets one of its own (`neueLaufKennung`, the same shape as
 * the middleware assigns it) — it is not an invented request but the name of the run, and by
 * it monitoring, AI usage and the core find their calls. While the run is going, its
 * ID applies (`imFadenDesLaufs`) — also when resuming from another request.
 */

export interface RequestContext {
  requestId: string;
  username?: string;
  appId?: number;
  /**
   * The device on which the person acts (PIN session, ADR 0328) — `logAudit` writes it along, without
   * any of the callers knowing about it.
   */
  device?: string;
  /** The role as which a manager is currently viewing the app (ADR 0334) — for the request log. */
  ansicht?: string;
  /**
   * Has this request already written a targeted audit entry? The admin audit trail
   * (`middleware/admin-audit.ts`, ADR 0174) writes its general entry only if not —
   * otherwise every change that is logged anyway would appear twice in the log.
   */
  auditWritten?: boolean;
}

const speicher = new AsyncLocalStorage<RequestContext>();

/**
 * The ID of the **run** that is currently going (ADR 0466) — separate from the request context, so that a
 * resume from a request carries the run's ID without replacing the request's
 * context (in it `logAudit` remembers `auditWritten` among other things for the admin trail).
 */
const laufFaden = new AsyncLocalStorage<string>();

/**
 * The shape of an ID — the same that the middleware accepts (`resolveRequestId`) and the core
 * adopts (core ADR-021: `^[A-Za-z0-9._-]{1,64}$`). Only it travels across the seam.
 */
export const KENNUNG_FORM = /^[A-Za-z0-9._-]{1,64}$/;

/** A new ID for a run without a request — a UUID like the middleware's (ADR 0466). */
export function neueLaufKennung(): string {
  return randomUUID();
}

/**
 * Run `fn` in the thread of the run (ADR 0466): `currentRequestId()` returns `kennung` in it — for the
 * logs, `ai_usage` and the header to the core. If it is already the running one, everything stays as it
 * is; a malformed one (existing data) changes nothing.
 */
export function imFadenDesLaufs<T>(kennung: string | null | undefined, fn: () => T): T {
  if (!kennung || !KENNUNG_FORM.test(kennung) || currentRequestId() === kennung) return fn();
  return laufFaden.run(kennung, fn);
}

/** Set the context for the duration of a call (the middleware wraps the request with it). */
export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return speicher.run(ctx, fn);
}

/**
 * The ID of the running thread: that of the run if one is going (ADR 0466), otherwise that of the request —
 * or `undefined` outside of both.
 */
export function currentRequestId(): string | undefined {
  return laufFaden.getStore() ?? speicher.getStore()?.requestId;
}

export function currentRequestContext(): RequestContext | undefined {
  return speicher.getStore();
}

/** Add fields to the running context (the auth middleware adds user and app later). */
export function enrichRequestContext(patch: Partial<RequestContext>): void {
  const store = speicher.getStore();
  if (!store) return;
  Object.assign(store, patch);
}
