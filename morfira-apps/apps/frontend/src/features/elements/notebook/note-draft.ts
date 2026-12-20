/**
 * Draft protection of the notebook (ADR 0520): unsaved text in the browser's **session storage**.
 *
 * Deliberately `sessionStorage`, not `localStorage`: it survives reloading, network outage and
 * recovery after a crash, but is emptied on sign-out (ADR 0171) — the text of a
 * private note does not stay lying around for the next person on a shared computer.
 */

export interface Draft {
  text: string;
  /** Version the draft started from. */
  base: number | null;
  /** Time (ms). */
  at: number;
  /** The unsaved text contains text from the writing aid (ADR 0619) — the mark travels with it. */
  aiAssisted?: boolean;
}

const KEY = 'morfira-notebook-draft:';
/** No larger draft is stored — the storage holds only a few megabytes for everything. */
const MAX_CHARS = 1_000_000;

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readDraft(noteId: string): Draft | null {
  try {
    const raw = store()?.getItem(KEY + noteId);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft>;
    if (typeof d.text !== 'string') return null;
    return {
      text: d.text,
      base: typeof d.base === 'number' ? d.base : null,
      at: typeof d.at === 'number' ? d.at : 0,
      ...(d.aiAssisted === true ? { aiAssisted: true } : {}),
    };
  } catch {
    return null;
  }
}

/** Returns whether the draft was stored — a full storage is not an error. */
export function writeDraft(noteId: string, draft: Draft): boolean {
  if (draft.text.length > MAX_CHARS) return false;
  try {
    store()?.setItem(KEY + noteId, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(noteId: string): void {
  try {
    store()?.removeItem(KEY + noteId);
  } catch {
    /* without storage there is nothing to clean up */
  }
}
