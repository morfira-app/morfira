import { createContext, useContext } from 'react';
import type { ElementValue, ElementSourceNotice } from '@morfira/types';

/**
 * **Why** is it reloading (ADR 0141)?
 *
 * `triggerReload` always knew the trigger (`changedRefName`), but did not pass it on — the
 * console said "Reload: A, B" without the reason. That is exactly the interesting half: "field
 * changed" is something different from "rule X" or "timer", and without this distinction
 * a reload loop looks like normal operation.
 *
 * The reason is **optional**: an input field that omits it means `value` — the default
 * is thus true and not guessed. It is named where it is not obvious.
 */
export type ReloadReasonKind =
  | 'value'
  | 'rule'
  | 'params'
  | 'timer'
  | 'server'
  | 'cascade'
  | 'deferred'
  | 'form'
  | 'manual';

export interface ReloadReason {
  kind: ReloadReasonKind;
  /** Woher genau — Ref-Name, Regelname, Ereignisname. */
  detail?: string;
}

export interface ReloadContextValue {
  /** Latest data per element ID (overwrites initialData when present) */
  liveData: Record<number, unknown[]>;
  /**
   * The data of the page load per element ID (ADR 0272). Elements at page level get it from the
   * renderer; children of a container read it via {@link childRows}. Optional, so that test shells
   * without a page load stay valid.
   */
  initialData?: Record<number, unknown[]>;
  /** Element IDs currently being reloaded */
  reloadingIds: ReadonlySet<number>;
  /**
   * Data sources that have failed (ADR 0112) — per element ID. A successful reload clears
   * the entry again; without that a one-time failure would stay forever.
   */
  elementErrors: Record<number, ElementSourceNotice>;
  /**
   * Sources that were cut off at their default limit (ADR 0307) — per element ID the limit.
   * Optional, so that test shells without a page load stay valid.
   */
  truncated?: Record<number, number>;
  /**
   * Sources that were not queried because a value is missing (acceptance, ADR 0443) — the empty state
   * says "waiting for a value" instead of "queried, nothing found".
   */
  waiting?: Record<number, true>;
  /**
   * Ref names of the elements whose selection another part of the page reads (ADR 0494, A8,
   * `collectSelectionReaders`). A table without its own setting for `selectable` then selects a row
   * on click. Optional, so that test shells without a page stay valid.
   */
  auswahlGelesen?: ReadonlySet<string>;
  /** Called by input elements after registering a new value */
  triggerReload: (
    changedRefName: string,
    elements: Record<string, ElementValue>,
    reason?: ReloadReason
  ) => void;
  /** Batched variant: reload everything depending on any of the given refs in one request (form apply). */
  triggerReloadMany: (
    changedRefNames: string[],
    elements: Record<string, ElementValue>,
    reason?: ReloadReason
  ) => void;
  /** Reload every element that has a data source (manual refresh / button action). */
  reloadAll: (elements: Record<string, ElementValue>, reason?: ReloadReason) => void;
}

export const ReloadContext = createContext<ReloadContextValue | null>(null);

export function useReloadContext(): ReloadContextValue {
  const ctx = useContext(ReloadContext);
  if (!ctx) throw new Error('useReloadContext must be used inside <PageRenderer>');
  return ctx;
}

/**
 * The rows of a container child (dialog, tab, container, form, wizard) — the same
 * fallback chain as for elements at page level: reloaded data before the data of the page load
 * (ADR 0272). Until then children only read `liveData`: what the server resolved on load never arrived,
 * and a form in the dialog with `?record_key=…` stood empty in create mode — "Speichern" (save) created
 * a second record (Dachdecker demo D6).
 */
export function childRows(ctx: Pick<ReloadContextValue, 'liveData' | 'initialData'>, id: number) {
  return ctx.liveData[id] ?? ctx.initialData?.[id] ?? KEINE_ZEILEN;
}

const KEINE_ZEILEN: unknown[] = [];
