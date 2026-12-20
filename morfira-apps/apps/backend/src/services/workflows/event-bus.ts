/**
 * Server-side workflow event bus (Phase 11) — the backend pendant to the frontend `TypedEventBus`.
 * Domain events (e.g. `action:completed`, or a workflow `emit_event` step) are emitted here; the
 * workflow trigger layer subscribes and matches them against `workflow_subscription` rows. A pure
 * leaf module with no engine/DB dependency, so emitting is always safe (a no-op without subscribers,
 * e.g. in tests where the trigger layer is never initialised).
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Longest chain of event-triggered workflow runs: run A emits an event that starts B, B one that
 * starts C … A workflow that emits an event it listens to itself ran endlessly before 2026-12
 * (README limitation). The depth travels in the async context of a run, so it also counts events
 * that an action inside the run emits (`action:completed`), not only `emit_event`.
 */
export const MAX_EVENT_CHAIN = 10;

const chainDepth = new AsyncLocalStorage<number>();

/** How many event-triggered runs lie behind the code running now (0 outside of such a run). */
export function eventChainDepth(): number {
  return chainDepth.getStore() ?? 0;
}

/** Runs `fn` as the `depth`-th link of an event chain — the trigger layer wraps each start. */
export function inEventChain<T>(depth: number, fn: () => T): T {
  return chainDepth.run(depth, fn);
}

export interface WorkflowEvent {
  name: string;
  payload: Record<string, unknown>;
  /**
   * Key of the payload that workflows receive but the event log (`application_event`)
   * does not store — the body of an incoming webhook (ADR 0441): it can carry
   * personal data and secrets of the remote end and would otherwise be stored on **every**
   * delivery, even if no workflow reads it.
   */
  unprotokolliert?: readonly string[];
  /** Depth of the event chain this event was emitted in (`eventChainDepth`); absent = 0. */
  chain?: number;
}

type Handler = (event: WorkflowEvent) => void;

const handlers = new Set<Handler>();

export function subscribeWorkflowEvents(handler: Handler): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}

export function emitWorkflowEvent(
  name: string,
  payload: Record<string, unknown>,
  opts: { unprotokolliert?: readonly string[] } = {}
): void {
  const chain = eventChainDepth();
  const event: WorkflowEvent = {
    name,
    payload,
    ...(opts.unprotokolliert ? { unprotokolliert: opts.unprotokolliert } : {}),
    ...(chain > 0 ? { chain } : {}),
  };
  for (const handler of handlers) {
    try {
      handler(event);
    } catch (err) {
      console.error('Workflow event handler failed:', err);
    }
  }
}

/** Glob-ish match: exact, or a trailing `*` wildcard (e.g. `action:*` matches `action:completed`). */
export function matchesEventPattern(pattern: string, eventName: string): boolean {
  if (pattern === eventName || pattern === '*') return true;
  if (pattern.endsWith('*')) return eventName.startsWith(pattern.slice(0, -1));
  return false;
}
