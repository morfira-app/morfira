import { create } from 'zustand';

/**
 * "Show me this column" — from a finding of the creation check ("Verhalten" (Behavior) group) into the
 * column list ("Daten" (Data) group), ADR 0258.
 *
 * Both editors are separate fields of the properties panel and do not know each other; the store
 * decouples them as `ai-assistant-store` does entry point and panel. The column list expands the column,
 * scrolls to it and sets the focus — and acknowledges the request so that a later expansion of a
 * different column does not jump back.
 */
export interface ColumnFocusRequest {
  elementId: number;
  field: string;
  /** Where the view goes: the column as a whole or its field "Vorbelegung beim Anlegen" (preset on creation). */
  target: 'column' | 'defaultValue';
}

interface ColumnFocusState {
  request: ColumnFocusRequest | null;
  focus: (request: ColumnFocusRequest) => void;
  clear: () => void;
}

export const useColumnFocusStore = create<ColumnFocusState>((set) => ({
  request: null,
  focus: (request) => set({ request }),
  clear: () => set({ request: null }),
}));
