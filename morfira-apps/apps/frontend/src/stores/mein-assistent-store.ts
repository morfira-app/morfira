import { create } from 'zustand';

/**
 * State of the “Mein Assistent” (My assistant) bar (ADR 0547). Separate from the user assistant's panel
 * (`user-assistant-store`): that one belongs to the app, this one to the person — the same across all apps.
 */
interface MeinAssistentState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useMeinAssistentStore = create<MeinAssistentState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
