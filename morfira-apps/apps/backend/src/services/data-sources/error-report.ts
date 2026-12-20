import type { DataSourceError } from '@morfira/types';
import { AppError } from '../../middleware/error-handler.js';
import { fehlerFuer, schrittFehlerInfo } from '../schritt-fehler-sicht.js';

/**
 * Translates a caught data source error into what the interface may show (ADR 0112).
 *
 * Two decisions are built into it:
 *
 *  - **The kind travels as a key, not as a sentence.** A German text from the backend would bypass
 *    the i18n (rule 14) and be wrong in an English interface.
 *  - **The remote system's plain text goes only to admins.** It is the best diagnosis there is —
 *    and at the same time the only thing in this chain that can gossip about the own setup
 *    (addresses, internal names, login masks of foreign systems). Whoever only uses the page
 *    gets the kind; whoever builds it gets the reason.
 */
export function describeDataSourceError(err: unknown, isAdmin: boolean): DataSourceError {
  const message = err instanceof Error ? err.message : String(err);
  // A structured error (`api` source, operation, ADR 0443) carries a neutral message and
  // the remote system's text separately — it is appended only here, and only for admins.
  const info = schrittFehlerInfo(err);
  const detail = isAdmin ? (fehlerFuer(message, info, true).error ?? message) : '';
  const bericht = describeDataSourceFailure(classifyDataSourceError(err), detail, isAdmin);
  // For admins also the parts: the interface translates the sentence (acceptance — before, there was
  // "connector_call Graph/personen: the service answered HTTP 403" even in the German interface).
  return isAdmin && info ? { ...bericht, schritt: info } : bericht;
}

/**
 * The kind of a caught error — as a step of its own, because the data sources have to record it
 * themselves in the debug path: there the handler catches the error and the caller's `catch` never
 * runs (B1). Without the kind only the text would remain, and from a text "not in time"
 * cannot reliably be told apart from "rejected".
 */
export function classifyDataSourceError(err: unknown): DataSourceError['kind'] {
  return isTimeout(err) ? 'timeout' : 'failed';
}

/**
 * The same verdict from **already decomposed** parts — the path for inspection mode, in which kind
 * and message come from `ElementDebug` instead of from a thrown error.
 */
export function describeDataSourceFailure(
  kind: DataSourceError['kind'],
  detail: string | undefined,
  isAdmin: boolean
): DataSourceError {
  return isAdmin && (detail ?? '').trim() !== '' ? { kind, detail: detail as string } : { kind };
}

/**
 * Detect a timeout. `AbortSignal.timeout` throws a `TimeoutError`; an aborted
 * fetch an `AbortError`. Both mean the same to the user: the remote system did not answer in
 * time — and that is something different from a rejection, because the remedy is a
 * different one (wait/retry instead of checking access).
 */
function isTimeout(err: unknown): boolean {
  // Also in the cause: the fetch path wraps the abort ("… not reachable: time limit
  // exceeded", `cause` = TimeoutError) — without this look it counted as "rejected".
  let e: unknown = err;
  for (let i = 0; i < 4 && e instanceof Error; i++) {
    if (e instanceof AppError) return false;
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Did **no answer** come from the remote system — time limit or network (second round, reviewer N5)? Only then
 * may a route report the error as 502/504 "remote system". Everything else is an error in the own
 * code and belongs in the error buffer as a 500 (`list_diagnostic_errors`), instead of being disguised as "not
 * reachable". Recognized by the cause chain: Node's `fetch failed`, a
 * socket/DNS/TLS code, or the wrapper of the fetch path ("… nicht erreichbar: …", ADR 0373).
 */
export function gegenstellenAusfall(err: unknown): 'timeout' | 'netz' | null {
  if (isTimeout(err)) return 'timeout';
  let e: unknown = err;
  for (let i = 0; i < 5 && e instanceof Error; i++) {
    if (e instanceof AppError) return null;
    const code = (e as { code?: unknown }).code;
    if (e.name === 'TypeError' && e.message === 'fetch failed') return 'netz';
    if (
      typeof code === 'string' &&
      /^(E[A-Z]+|UND_ERR_[A-Z_]+|CERT_[A-Z_]+|[A-Z_]+_CERT|UNABLE_TO_[A-Z_]+)$/.test(code)
    )
      return 'netz';
    if (/ nicht erreichbar: /.test(e.message)) return 'netz';
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}
