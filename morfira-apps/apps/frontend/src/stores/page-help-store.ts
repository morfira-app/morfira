import { create } from 'zustand';

/**
 * The end-user help of the page currently shown (`page.meta.help`, ADR 0364).
 *
 * The help sits in the help menu of the header, no longer as a “?” on the page — the button
 * forced a line of its own, even if the page showed no heading. The header belongs
 * to the shell, though, and does not know the page; the `PageRenderer` therefore registers the help here.
 * Only the renderer that shows the actual page (`announceHelp`) registers — not the preview in the
 * page builder, otherwise the header there would offer the help of an unsaved draft.
 */
export interface PageHelp {
  /** Markdown as the builder wrote it. */
  content: string;
  /** Header of the dialog. */
  pageTitle: string;
}

interface PageHelpState {
  help: PageHelp | null;
  /** Dialog open. If the help changes (another page, back button), it closes. */
  open: boolean;
  setHelp: (help: PageHelp | null) => void;
  setOpen: (open: boolean) => void;
}

export const usePageHelpStore = create<PageHelpState>((set) => ({
  help: null,
  open: false,
  setHelp: (help) => set({ help, open: false }),
  setOpen: (open) => set((s) => ({ open: open && s.help !== null })),
}));

/**
 * Help from the page metadata — `null` if no text is stored. A menu entry that
 * opens an empty dialog would promise help that the page does not have.
 */
export function pageHelpOf(meta: {
  help?: string | undefined;
  heading?: string | undefined;
  title?: string | undefined;
}): PageHelp | null {
  const content = meta.help;
  if (!content?.trim()) return null;
  return { content, pageTitle: meta.heading || meta.title || '' };
}
