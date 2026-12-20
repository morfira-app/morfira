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

export class TypedEventBus {
  private listeners = new Map<keyof PageEvents, Set<AnyHandler>>();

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

  emit<K extends keyof PageEvents>(event: K, payload: PageEvents[K]): void {
    for (const handler of this.listeners.get(event) ?? []) {
      try {
        handler(payload);
      } catch (err) {
        // A faulty subscriber must not break sibling subscribers or the emitter.
        console.error(`Event handler for '${String(event)}' failed:`, err);
      }
    }
  }
}
