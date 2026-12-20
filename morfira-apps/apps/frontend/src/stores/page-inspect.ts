import type { ElementSourceNotice, ElementDebug } from '@morfira/types';

/**
 * What the diagnostics window knows about the **page currently open** (ADR 0142).
 *
 * The window hangs on the header — thus outside the page viewer whose state it is meant to show.
 * Instead of lifting the state up (and thereby sending every reload through the shell), the
 * viewer registers a **reader** here, just like the page context does for the trace (ADR 0141): as long as
 * the window is closed, this costs nothing.
 *
 * The visibility information goes the opposite way — it arises **in** the element (only the
 * `ElementWrapper` knows overrides and rules) and is stored here when it changes.
 */

export interface ElementInspect {
  id: number;
  ref: string | null;
  type: string;
  /** Type of the data source (`sql`, `api`, `record`, …) — `null` for an element without a source. */
  sourceType: string | null;
  /**
   * The data source itself — for the test run in the element view (`test-data-source`, ADR 0115).
   * It stays in the browser: the bundle does **not** take it over (allowlist, ADR 0142).
   */
  dataSource?: Record<string, unknown>;
  /** Rows that the element currently shows. */
  rowCount: number;
  /** Failed source (ADR 0112). */
  error?: ElementSourceNotice;
  /** Debug line of the last run, if there is one (inspection mode). */
  debug?: ElementDebug;
  /** The parameter names that the source filters on (`${params.X}`) — for the hints (ADR 0145). */
  sourceParams: string[];
  /** Refs that this element depends on, and those that depend on it. */
  dependsOn: string[];
  dependents: string[];
  /** Currently being reloaded. */
  reloading: boolean;
  /** Deferred and still without data (ADR 0097). */
  deferred: boolean;
}

export interface HiddenInfo {
  /** By what: a rule action (`override`) or a visibility rule of the configuration. */
  by: 'override' | 'rule';
  /** The readable reason — rule name or the condition with its actual value. */
  reason: string;
}

export interface PageInspect {
  appId: number;
  pageId: number;
  pageSlug: string;
  elements: ElementInspect[];
  /** The runtime parameters of the page — without them “parameter missing” cannot be recognized. */
  params: Record<string, string>;
  /** The page's UI rules with their trigger — for the hint “never fired”. */
  rules: Array<{ name: string; trigger: string }>;
}

let leser: (() => PageInspect) | null = null;
const versteckt = new Map<string, HiddenInfo>();
const listeners = new Set<() => void>();
let version = 0;

function notify(): void {
  version++;
  for (const l of listeners) {
    try {
      l();
    } catch (err) {
      console.error('Diagnose-Abonnent gescheitert:', err);
    }
  }
}

export function registerPageInspect(fn: () => PageInspect): () => void {
  leser = fn;
  notify();
  return () => {
    if (leser === fn) {
      leser = null;
      versteckt.clear();
      notify();
    }
  };
}

export function getPageInspect(): PageInspect | null {
  return leser ? leser() : null;
}

/** Reports that an element is hidden — or (with `null`) that it is visible again. */
export function setHidden(ref: string, info: HiddenInfo | null): void {
  const vorher = versteckt.get(ref);
  if (!info) {
    if (!vorher) return;
    versteckt.delete(ref);
    notify();
    return;
  }
  if (vorher && vorher.by === info.by && vorher.reason === info.reason) return;
  versteckt.set(ref, info);
  notify();
}

export function getHidden(ref: string): HiddenInfo | undefined {
  return versteckt.get(ref);
}

/** Version as snapshot for `useSyncExternalStore` — the reader itself is not reference-stable. */
export function getInspectVersion(): number {
  return version;
}

export function subscribeInspect(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
