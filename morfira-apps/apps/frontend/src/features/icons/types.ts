import type { ReactNode } from 'react';

/**
 * A pluggable icon library (e.g. Boxicons, Lucide). New libraries are added by
 * registering an `IconSet` — never by special-casing the picker or renderer
 * (mirrors the element / action-step registries, Coding-Regel 15).
 */
export interface IconSet {
  /** Stable id used as the prefix in a stored icon value (`<id>:<name>`). */
  id: string;
  /** Human-readable label shown as the set's tab in the picker. */
  label: string;
  /** All selectable icon names of this set (without the `<id>:` prefix). */
  names: readonly string[];
  /** Render a single icon of this set. `className` controls size/color (Tailwind). */
  render: (name: string, className?: string) => ReactNode;
}

/**
 * Stored icon values are fully qualified as `"<setId>:<name>"`
 * (e.g. `"boxicons:bx-home"`) so the same field can address any registered set.
 */
export interface ParsedIcon {
  setId: string;
  name: string;
}

/** Parse a stored icon value. Returns `null` for empty/legacy (non-qualified) values. */
export function parseIconValue(value: string | undefined): ParsedIcon | null {
  if (!value) return null;
  const idx = value.indexOf(':');
  if (idx <= 0 || idx >= value.length - 1) return null;
  return { setId: value.slice(0, idx), name: value.slice(idx + 1) };
}

/** Build a stored icon value from a set id and icon name. */
export function toIconValue(setId: string, name: string): string {
  return `${setId}:${name}`;
}
