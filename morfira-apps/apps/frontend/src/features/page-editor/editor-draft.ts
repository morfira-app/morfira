import type { PageLayout, PageMeta } from '@morfira/types';
import type { Breakpoint, EditorElement } from './editor-store.js';

/**
 * Local draft of the page builder (README limitation “unsaved changes are lost when the login
 * expires”, fixed 2026-12).
 *
 * While the editor holds unsaved changes, their state is kept in `localStorage` per page. When the
 * login expires, the client signs out and reloads — the draft survives that, a closed tab and a
 * crashed browser as well. Opening the page again offers to restore it. A successful save or a
 * deliberate discard removes it.
 *
 * `localStorage` stays on this device and in this browser profile; nothing leaves the machine. If
 * it is full or blocked, the editor works as before, only without the safety net.
 */

export interface EditorDraft {
  pageId: number;
  /** The concurrency token the draft is based on — a restored draft saves against it (409 if stale). */
  baseUpdatedAt: string | null;
  meta: PageMeta;
  elements: EditorElement[];
  layouts: Record<Breakpoint, PageLayout>;
  /** When the draft was written (ms since epoch). */
  savedAt: number;
}

const PREFIX = 'morfira.editor-draft.';

export function writeDraft(draft: EditorDraft): void {
  try {
    localStorage.setItem(PREFIX + draft.pageId, JSON.stringify(draft));
  } catch {
    // Quota exceeded or storage blocked: no safety net, the editor still works.
  }
}

export function readDraft(pageId: number): EditorDraft | null {
  try {
    const raw = localStorage.getItem(PREFIX + pageId);
    if (!raw) return null;
    const draft = JSON.parse(raw) as EditorDraft;
    return draft && draft.pageId === pageId && Array.isArray(draft.elements) ? draft : null;
  } catch {
    return null;
  }
}

export function clearDraft(pageId: number): void {
  try {
    localStorage.removeItem(PREFIX + pageId);
  } catch {
    // nothing to do
  }
}

/** Does the draft differ from what the editor just loaded? An identical draft is not worth asking. */
export function draftDiffers(
  draft: EditorDraft,
  loaded: { meta: PageMeta; elements: EditorElement[]; layouts: Record<Breakpoint, PageLayout> }
): boolean {
  return (
    JSON.stringify([draft.meta, draft.elements, draft.layouts]) !==
    JSON.stringify([loaded.meta, loaded.elements, loaded.layouts])
  );
}
