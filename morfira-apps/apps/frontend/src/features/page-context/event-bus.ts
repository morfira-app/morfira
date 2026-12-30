import type { RuleAction } from '@morfira/types';

/**
 * Typed runtime event bus. The single, in-page pub/sub channel for
 * cross-element and cross-feature signalling. Workflows/pipelines (separate document)
 * dock onto this by subscribing to / emitting these events — they never reach into
 * element internals directly.
 */
export interface PageEvents {
  'element:value-changed': { refName: string; value: unknown; previousValue: unknown };
  'element:data-loaded': { refName: string; rowCount: number };
  'element:form-submit': { refName: string };
  'element:error': { refName: string; error: Error };
  'page:params-changed': { params: Record<string, string> };
  'action:completed': { actionId: string; result: unknown };
  'action:failed': { actionId: string; error: Error };
  /** Result vars of a run were written onto page elements (resultMappings) — dependents reload. */
  'action:vars-applied': { refs: string[]; source?: string };
  'ui-rule:triggered': { ruleName: string; actions: RuleAction[] };
  /**
   * An element is to trigger its action as if it had been clicked — e.g. Enter in an input field
   * with `submitRef` (ADR 0197). Only the element whose `ref_name` is meant listens.
   */
  'element:submit': { refName: string; source?: string };
  /** Input elements are to clear their value — after a successful action with `clearRefs`. */
  'element:clear': { refs: string[]; source?: string };
  /** Generic, user-defined event emitted via the `emit_event` action / button. */
  custom: { name: string; source?: string; payload?: unknown };
}

export type EventHandler<K extends keyof PageEvents> = (payload: PageEvents[K]) => void;
type AnyHandler = (payload: unknown) => void;

export type Unsubscribe = () => void;

/**
 * How long a named event waits for its receiver. Longer than an element takes to load on a slow line,
 * shorter than a person holds on to one intention — whoever opens the tab with the dialog a minute
 * later is not greeted by it.
 */
export const HOLD_MS = 10_000;

export class TypedEventBus {
  private listeners = new Map<keyof PageEvents, Set<AnyHandler>>();
  private receivers = new Map<string, Set<EventHandler<'custom'>>>();
  private held = new Map<string, { event: PageEvents['custom']; at: number }>();

  on<K extends keyof PageEvents>(event: K, handler: EventHandler<K>): Unsubscribe {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler as AnyHandler);
    return () => {
      this.listeners.get(event)?.delete(handler as AnyHandler);
    };
  }

  once<K extends keyof PageEvents>(event: K, handler: EventHandler<K>): Unsubscribe {
    const off = this.on(event, (payload) => {
      off();
      handler(payload);
    });
    return off;
  }

  /**
   * Subscribes as the **receiver** of a named `custom` event: the dialog to its `openEvent`, the table
   * to the event that opens its capture (ADR 0641).
   *
   * Every element loads its own module. A button is there earlier than the dialog it opens, and until
   * then a click in between fell into the void — the page looked finished, the person clicked, nothing
   * happened. An event without a receiver therefore waits (`HOLD_MS`) and is delivered to the first one
   * that arrives: once, and of several clicks only the last.
   *
   * `on('custom', …)` stays for whoever merely listens (rules, trace, reload): a listener neither
   * consumes an event nor gets one it missed.
   */
  receive(name: string, handler: EventHandler<'custom'>): Unsubscribe {
    const known = this.receivers.get(name) ?? new Set<EventHandler<'custom'>>();
    this.receivers.set(name, known.add(handler));
    const waiting = this.held.get(name);
    this.held.delete(name);
    if (waiting && Date.now() - waiting.at <= HOLD_MS) call('custom', handler, waiting.event);
    return () => {
      known.delete(handler);
    };
  }

  emit<K extends keyof PageEvents>(event: K, payload: PageEvents[K]): void {
    for (const handler of this.listeners.get(event) ?? []) call(event, handler, payload);
    if (event === 'custom') this.deliver(payload as PageEvents['custom']);
  }

  private deliver(event: PageEvents['custom']): void {
    const receivers = [...(this.receivers.get(event.name) ?? [])];
    for (const handler of receivers) call('custom', handler, event);
    if (receivers.length === 0) this.held.set(event.name, { event, at: Date.now() });
  }
}

/** A faulty subscriber must not break sibling subscribers or the emitter. */
function call<P>(event: keyof PageEvents, handler: (payload: P) => void, payload: P): void {
  try {
    handler(payload);
  } catch (err) {
    console.error(`Event handler for '${String(event)}' failed:`, err);
  }
}
