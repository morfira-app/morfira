import { useBestandteilStore } from '../../stores/bestandteil-store.js';

/**
 * Is the app of the address a **built-in part of Morfira** (ADR 0450)? — for runtime building
 * blocks (empty state, inspection view) that only want to offer a jump into the builder.
 *
 * Deliberately **without** a query of its own: the `AppShell` stores the short names of the
 * built-in parts from its app list in `bestandteil-store.ts`. Without an entry the app counts as
 * not one — the jump then stays as before, and the notice in the builder says the rest.
 */
export function useBestandteilImCache(appSlug: string | undefined): boolean {
  return useBestandteilStore((s) => !!appSlug && s.kuerzel.includes(appSlug));
}
