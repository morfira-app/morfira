import { create } from 'zustand';

/**
 * State of the admin AI assistant panel (ADR 0084): the panel hangs in the AppShell, but the
 * “Analyze with AI” entry points sit at the place of the problem (test run, problems panel,
 * monitoring drilldown). The store decouples the two: an entry point opens the panel and stores the
 * prepared analysis message; the chat consumes it as an input SUGGESTION — it is sent
 * only when the admin does so (no unrequested LLM call).
 */
interface AiAssistantState {
  open: boolean;
  /** Prefilled message from an entry point — `null` as soon as the chat has taken it over. */
  pendingPrompt: string | null;
  /**
   * The diagnostic bundle v2 of the page from which it was opened (ADR 0146) — redacted and
   * built from an allowlist (ADR 0142). It travels as a context block with the message **if** the admin
   * sends; like the suggestion above, nothing is sent on its own here either.
   *
   * It stays until the chat consumes it or the panel is closed: a bundle from
   * a page that was left long ago would be information about the wrong state.
   */
  pendingDiagnostics: string | null;
  setOpen: (open: boolean) => void;
  openWithPrompt: (prompt: string) => void;
  openWithDiagnostics: (prompt: string, bundle: string) => void;
  clearPrompt: () => void;
  clearDiagnostics: () => void;
}

export const useAiAssistantStore = create<AiAssistantState>((set) => ({
  open: false,
  pendingPrompt: null,
  pendingDiagnostics: null,
  setOpen: (open) => set(open ? { open } : { open, pendingDiagnostics: null }),
  openWithPrompt: (prompt) => set({ open: true, pendingPrompt: prompt }),
  openWithDiagnostics: (prompt, bundle) =>
    set({ open: true, pendingPrompt: prompt, pendingDiagnostics: bundle }),
  clearPrompt: () => set({ pendingPrompt: null }),
  clearDiagnostics: () => set({ pendingDiagnostics: null }),
}));
