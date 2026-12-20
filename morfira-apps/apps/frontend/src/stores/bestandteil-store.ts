import { create } from 'zustand';

/**
 * Which apps are **built-in parts of Morfira** (ADR 0450) — as slugs, set by the `AppShell`
 * from its app list. Cross-cutting (stores/), because runtime building blocks (empty state,
 * inspection view) read it without querying the app list themselves: they render in every page and
 * in many tests without a query context.
 */
interface BestandteilState {
  kuerzel: readonly string[];
  setzeKuerzel: (kuerzel: readonly string[]) => void;
}

export const useBestandteilStore = create<BestandteilState>((set) => ({
  kuerzel: [],
  setzeKuerzel: (kuerzel) => set({ kuerzel }),
}));
