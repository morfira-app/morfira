import { create } from 'zustand';

/**
 * State of the user assistant panel (ADR 0101). Separate from the admin panel
 * (`ai-assistant-store`), because both may be open at the same time: an administrator can, in
 * the same session, build **and** ask, and the two assistants have nothing to do with each other.
 */
interface UserAssistantState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useUserAssistantStore = create<UserAssistantState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
