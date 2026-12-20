import type { ReactNode } from 'react';
import { type IconSet, parseIconValue } from './types.js';

const registry = new Map<string, IconSet>();

/** Register an icon library. A new library = one call here — no renderer changes. */
export function registerIconSet(set: IconSet): void {
  registry.set(set.id, set);
}

export function getIconSet(id: string): IconSet | undefined {
  return registry.get(id);
}

/** All registered sets, in registration order — drives the picker's tabs. */
export function listIconSets(): IconSet[] {
  return Array.from(registry.values());
}

/**
 * Render a stored icon value (`"<setId>:<name>"`) via its set. Returns `null`
 * for empty, legacy or unknown values so callers can fall back gracefully.
 */
export function renderIcon(value: string | undefined, className?: string): ReactNode {
  const parsed = parseIconValue(value);
  if (!parsed) return null;
  const set = registry.get(parsed.setId);
  if (!set) return null;
  return set.render(parsed.name, className);
}
