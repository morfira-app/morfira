import type { ContextTree, ElementValue } from '@morfira/types';
import { resolveTokens } from '@morfira/token-resolver';
import { TypedEventBus } from './event-bus.js';
import { noteTrace, wertKurz } from '../../stores/page-trace.js';

export type Unsubscribe = () => void;

/** Imperative, rule-driven presentation overrides for an element (set by the UI-Rules engine). */
export interface ElementOverride {
  hidden?: boolean;
  disabled?: boolean;
  className?: string;
  style?: Record<string, string>;
  /**
   * **Who** set this — the name of the rule (ADR 0142). Without it the element view answers
   * "hidden" with "yes", but not with "by what"; and that is exactly the question.
   */
  by?: string;
}

export interface PageContextState {
  register: (refName: string, value: ElementValue) => void;
  unregister: (refName: string) => void;
  /**
   * Resolves the tokens of a template. `encode` encodes only the **inserted** values (e.g.
   * `escapeHtml` for the HTML mode of the text element, ADR 0173) — the template itself stays.
   */
  resolve: (template: string, encode?: (value: string) => string) => string;
  /** Subscribe to changes of a single element value. */
  subscribe: (refName: string, cb: (value: ElementValue) => void) => Unsubscribe;
  /** Subscribe to *any* element-value change (used by token/expression consumers). */
  subscribeAny: (cb: () => void) => Unsubscribe;
  /**
   * How many changes `subscribeAny` has reported so far. A component reads the tree **while
   * rendering** but hears changes only from its effect on; with the counter it notices what it
   * missed in between (ADR 0639, see `useRerender`).
   */
  valuesVersion: () => number;
  getTree: () => ContextTree;
  /** Cross-page state lives in the `flow` scope and is persisted (see flow-store). */
  setFlow: (key: string, value: string) => void;
  /**
   * Resets the page parameters (ADR 0134).
   *
   * The context was created once at mount — a change of the URL parameters never reached it.
   * Setting a search parameter, however, causes **no re-mount**: the route stays the same.
   * A row button that sets `?film=42` therefore left `${params.film}` empty.
   */
  setParams: (params: Record<string, string>) => void;
  // ── Rule-driven presentation overrides ──
  setOverride: (refName: string, patch: ElementOverride) => void;
  getOverride: (refName: string) => ElementOverride | undefined;
  subscribeOverrides: (cb: () => void) => Unsubscribe;
  /** The same counter for `subscribeOverrides`. */
  overridesVersion: () => number;
  /** Typed event bus — the docking point for rules, buttons and (future) workflows. */
  readonly bus: TypedEventBus;
}

export function createPageContextState(initialContext: ContextTree): PageContextState {
  const tree: ContextTree = {
    ...initialContext,
    page: {
      ...initialContext.page,
      elements: { ...initialContext.page.elements },
    },
    flow: { ...(initialContext.flow ?? {}) },
  };

  const subscribers = new Map<string, Set<(val: ElementValue) => void>>();
  const anySubscribers = new Set<() => void>();
  const overrides = new Map<string, ElementOverride>();
  const overrideSubscribers = new Set<() => void>();
  const bus = new TypedEventBus();

  let valuesVersion = 0;
  let overridesVersion = 0;
  const notifyAny = () => {
    valuesVersion++;
    anySubscribers.forEach((cb) => cb());
  };
  const notifyOverrides = () => {
    overridesVersion++;
    overrideSubscribers.forEach((cb) => cb());
  };

  return {
    setParams(params) {
      // Replace only the parameters: `page.elements` holds the registered values of the elements,
      // and a URL change must not lose them.
      const gleich =
        Object.keys(params).length === Object.keys(tree.params ?? {}).length &&
        Object.entries(params).every(([k, v]) => (tree.params ?? {})[k] === v);
      if (gleich) return;
      tree.params = { ...params };
      notifyAny();
      noteTrace({
        kind: 'context',
        detail: `setParams ${Object.entries(params)
          .map(([k, v]) => `${k}=${wertKurz(v)}`)
          .join(', ')}`,
      });
      // **The channel `page:params-changed` is served** (B2): it was declared, never
      // emitted and never subscribed to. A parameter change is the trigger that explains most
      // reloads — without it the trace shows a reload without a reason.
      bus.emit('page:params-changed', { params: { ...params } });
    },
    register(refName, value) {
      const previous = tree.page.elements[refName]?.value;
      tree.page.elements[refName] = value;
      subscribers.get(refName)?.forEach((cb) => cb(value));
      notifyAny();
      // The trace (ADR 0141): values that change **after** loading used to be invisible —
      // they are exactly what explains why a source suddenly filters differently.
      noteTrace({
        kind: 'context',
        ref: refName,
        detail: `register ${wertKurz(value.value)} (${value._type ?? '—'})`,
      });
      bus.emit('element:value-changed', { refName, value: value.value, previousValue: previous });
    },

    unregister(refName) {
      delete tree.page.elements[refName];
      subscribers.delete(refName);
      notifyAny();
      noteTrace({ kind: 'context', ref: refName, detail: 'unregister' });
    },

    resolve(template, encode) {
      return resolveTokens(template, tree, false, encode ? { encode } : {});
    },

    subscribe(refName, cb) {
      if (!subscribers.has(refName)) subscribers.set(refName, new Set());
      subscribers.get(refName)!.add(cb);
      return () => {
        subscribers.get(refName)?.delete(cb);
      };
    },

    subscribeAny(cb) {
      anySubscribers.add(cb);
      return () => {
        anySubscribers.delete(cb);
      };
    },

    valuesVersion: () => valuesVersion,

    getTree: () => tree,

    setFlow(key, value) {
      tree.flow[key] = value;
      notifyAny();
      noteTrace({ kind: 'context', ref: key, detail: `setFlow ${wertKurz(value)}` });
    },

    setOverride(refName, patch) {
      const current = overrides.get(refName) ?? {};
      const next = { ...current, ...patch };
      overrides.set(refName, next);
      notifyOverrides();
      // Only real changes: the rule engine resets overrides on **every** evaluation
      // (including "stays visible"), and that is not an event.
      if (JSON.stringify(current) !== JSON.stringify(next)) {
        noteTrace({
          kind: 'context',
          ref: refName,
          detail: `override ${Object.entries(patch)
            .map(([k, v]) => `${k}=${wertKurz(v)}`)
            .join(', ')}`,
        });
      }
    },

    getOverride: (refName) => overrides.get(refName),

    subscribeOverrides(cb) {
      overrideSubscribers.add(cb);
      return () => {
        overrideSubscribers.delete(cb);
      };
    },

    overridesVersion: () => overridesVersion,

    bus,
  };
}
