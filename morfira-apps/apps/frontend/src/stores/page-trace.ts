/**
 * The **page trace** (ADR 0141, building block 1 of the runtime diagnostics).
 *
 * The browser had the most complete view of the page and forgot it immediately: which rule
 * fired, which event triggered which reload, which action ran with which result,
 * which call took how long — nobody recorded any of it. A cause-and-effect chain
 * (“field changed → rule X → reload of A and B → B failed”) could not be reconstructed.
 *
 * Three decisions underpin this file:
 *
 *  - **Always collect, not only in inspection mode** (E1). The value lies in “what just
 *    happened” — and that is over once the admin has to look for the switch first. For non-admins
 *    nothing visible changes.
 *  - **Outside the React path.** An ordinary module state with subscribers, no
 *    store hook: as long as nobody is looking, an entry costs one array write and
 *    nothing else — no re-render, no context propagation. The window reads via
 *    `useSyncExternalStore`; the notification is batched in a microtask so that ten
 *    entries in one go result in one re-render and not ten.
 *  - **No data rows.** An entry carries numbers and short forms — never the content of a row.
 *    This is the prerequisite for the trace being allowed into a shareable diagnostics bundle.
 */

/** The kinds of trace — each has its collection point in the code (see ADR 0141). */
export type TraceKind =
  | 'page:load'
  | 'page:error'
  | 'resolve'
  | 'rule:hit'
  | 'bus'
  | 'action:run'
  | 'api'
  | 'sse'
  | 'context'
  | 'error'
  | 'nav';

export interface TraceEntry {
  /** Sequence number — stable identity for lists and for “what has happened since”. */
  id: number;
  at: string;
  kind: TraceKind;
  /** Element ref, rule name, event name — what the entry refers to. */
  ref?: string;
  /** A **short form**, already truncated. Never a data row. */
  detail: string;
  requestId?: string;
  durationMs?: number;
  status?: 'ok' | 'error';
  /** Run number of an action/workflow — the jump into the monitoring drilldown. */
  runId?: number;
  /** Affected element IDs (reload) — for the filter “what hung on this element?”. */
  elementIds?: number[];
}

export type TraceInput = Omit<TraceEntry, 'id' | 'at'> & { at?: string };

/**
 * How many entries the trace holds. A few hundred small objects: enough for “what just
 * happened” and far below what measurably costs memory (spike V1). When the buffer overflows,
 * the oldest drops out — a trace is not a log.
 */
export const TRACE_MAX = 400;

/** Length to which every short form is truncated before it goes into the trace. */
const DETAIL_MAX = 200;

let entries: TraceEntry[] = [];
let snapshot: readonly TraceEntry[] = entries;
let nextId = 1;
let notifyScheduled = false;
const listeners = new Set<() => void>();

/** Truncates a short form and marks the truncation — a cut-off text should show that. */
export function kurzform(text: string, max = DETAIL_MAX): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * A value as a short form for the trace: numbers and strings directly, everything else as terse
 * JSON. **Never** as a complete data row — the truncation is part of the promise that the trace
 * stays shareable.
 */
export function wertKurz(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return kurzform(value, 60);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.length}]`;
  try {
    return kurzform(JSON.stringify(value), 60);
  } catch {
    return '[Objekt]';
  }
}

function notify(): void {
  if (notifyScheduled) return;
  notifyScheduled = true;
  queueMicrotask(() => {
    notifyScheduled = false;
    snapshot = entries.slice();
    for (const listener of listeners) {
      try {
        listener();
      } catch (err) {
        // A faulty subscriber must topple neither the trace nor its neighbors.
        console.error('Spur-Abonnent gescheitert:', err);
      }
    }
  });
}

/** Append an entry. The one write point — all collection points converge here. */
export function noteTrace(input: TraceInput): TraceEntry {
  const entry: TraceEntry = {
    ...input,
    detail: kurzform(input.detail),
    id: nextId++,
    at: input.at ?? new Date().toISOString(),
  };
  entries.push(entry);
  if (entries.length > TRACE_MAX) entries = entries.slice(-TRACE_MAX);
  notify();
  return entry;
}

/** The read handle for `useSyncExternalStore` — stable reference as long as nothing was added. */
export function getTraceSnapshot(): readonly TraceEntry[] {
  return snapshot;
}

export function subscribeTrace(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearTrace(): void {
  entries = [];
  snapshot = entries;
  notify();
}

/**
 * The context tree of the page currently open — **only the names and short forms**, never the rows.
 *
 * It lives here and not in the page context because two readers outside the provider need it:
 * the diagnostics window and the session bundle (ADR 0061), whose “state” section was until then
 * **always empty** — nobody filled `contextScopes` (B3).
 */
export interface ContextSnapshotEntry {
  scope: string;
  key: string;
  value: string;
}

let leser: (() => readonly ContextSnapshotEntry[]) | null = null;

/**
 * The page context registers a **reader**, not a value. A value would have to be rebuilt on every change
 * — that is, on every keystroke in an input field; a reader costs nothing
 * as long as nobody is looking. What comes back is the deregistration; it removes only its own entry,
 * so that a page change does not deregister the new reader again.
 */
export function registerContextReader(fn: () => readonly ContextSnapshotEntry[]): () => void {
  leser = fn;
  return () => {
    if (leser === fn) leser = null;
  };
}

export function getContextSnapshot(): readonly ContextSnapshotEntry[] {
  return leser ? leser() : [];
}

/** The scope names with counts — exactly the line that the session bundle expects (B3). */
export function contextScopeSummary(): string[] {
  const zaehler = new Map<string, number>();
  for (const e of getContextSnapshot()) zaehler.set(e.scope, (zaehler.get(e.scope) ?? 0) + 1);
  return [...zaehler.entries()].map(([scope, n]) => `${scope} (${n})`);
}
