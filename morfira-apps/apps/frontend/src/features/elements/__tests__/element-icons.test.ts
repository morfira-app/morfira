// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ELEMENT_ICON_FALLBACK, elementIcon, iconedElementTypes } from '../element-icons.js';
import { STEP_TYPES } from '../../admin/action-steps.js';
import { WF_STEP_TYPES } from '../../admin/workflow-steps.js';
import { stepIcon } from '../../admin/flow-builder/step-icons.js';

/**
 * Coverage guard for the palette icons (counterpart to `help-coverage.test.ts`).
 *
 * The icon maps are `Record<string, string>` — TypeScript therefore enforces **no**
 * completeness, and a new type silently falls back to the empty square. That is exactly how it
 * stood: 49 of 60 element types and 3 action steps without an icon. In a palette in which two
 * thirds of the tiles look alike, the image no longer helps with searching.
 *
 * (The report blocks need nothing here: their map is `Record<ReportBlockType, string>` and
 * is thus already secured by the compiler.)
 */

const REGISTRY = resolve(process.cwd(), 'src', 'features', 'elements', 'registry.ts');

/** Element types from registry.ts (only the `  type: '...'` lines at top-level indentation). */
function registeredElementTypes(): string[] {
  const src = readFileSync(REGISTRY, 'utf8');
  return [...src.matchAll(/^ {2}type: '([^']+)',?$/gm)].map((m) => m[1]!);
}

describe('Element-Icons', () => {
  const types = registeredElementTypes();

  it('finds the registry (the test would be vacuously green otherwise)', () => {
    expect(types.length).toBeGreaterThan(50);
  });

  it('assigns an icon to every registered element type', () => {
    const missing = types.filter((t) => elementIcon(t) === ELEMENT_ICON_FALLBACK);
    expect(missing, `ohne Icon: ${missing.join(', ')}`).toEqual([]);
  });

  it('carries no icon for a type that no longer exists', () => {
    const stale = iconedElementTypes().filter((t) => !types.includes(t));
    expect(stale, `verwaist: ${stale.join(', ')}`).toEqual([]);
  });

  it('degrades unknown types to the placeholder instead of throwing', () => {
    expect(elementIcon('gibt-es-nicht')).toBe(ELEMENT_ICON_FALLBACK);
  });

  it('keeps icons distinctive enough to tell groups apart', () => {
    // No claim to consistent uniqueness (related types may share an image),
    // but a single character for a third of the palette would be the old problem again.
    const icons = types.map(elementIcon);
    expect(new Set(icons).size).toBeGreaterThan(types.length * 0.8);
  });
});

describe('Step-Icons', () => {
  it('assigns an icon to every action step type', () => {
    const missing = STEP_TYPES.filter((t) => stepIcon(t) === '⬜');
    expect(missing, `ohne Icon: ${missing.join(', ')}`).toEqual([]);
  });

  it('assigns an icon to every workflow step type', () => {
    const missing = WF_STEP_TYPES.filter((t) => stepIcon(t) === '⬜');
    expect(missing, `ohne Icon: ${missing.join(', ')}`).toEqual([]);
  });
});
