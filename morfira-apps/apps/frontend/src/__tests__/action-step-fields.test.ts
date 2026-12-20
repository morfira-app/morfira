// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { actionStepSchema, type ActionStepType } from '@morfira/zod-schemas';

import { actionStepFieldRegistry } from '../features/admin/action-step-fields/index.js';

/**
 * Guard for rule 15a (registry instead of a type chain in the step form — the same pattern that rule
 * 15c prescribes for workflow steps). `ActionStepFields.tsx` was a 1,517-line `switch` over 35
 * step types, while the engine core next door is forbidden exactly that by `engine-dispatch.test.ts`.
 * Two classes of drift are secured here:
 *
 *  1. **Coverage:** every type of the Zod union has a field component — otherwise the builder would
 *     show a step without input fields, and silently at that (the registry then simply returns `undefined`).
 *  2. **No fallback:** the dispatcher stays free of type branches; a new step type is
 *     a registry entry, not an intervention in the shared file.
 */

type DiscriminatedLiteralUnion = {
  options: ReadonlyArray<{ shape: { type: { value: string } } }>;
};
const ACTION_TYPES = (actionStepSchema as unknown as DiscriminatedLiteralUnion).options.map(
  (o) => o.shape.type.value
);

/**
 * Read the source text of an admin file. Deliberately via `process.cwd()` (= the frontend package Vitest
 * runs from) instead of `import.meta.url` as in the backend counterpart `engine-dispatch.test.ts`:
 * under the jsdom environment Vite transforms the test file, and `import.meta.url` is then a
 * server-absolute path (`/src/__tests__/…`) instead of a `file://` URL — `fileURLToPath` then yields
 * a path from the file system root, and reading fails.
 */
const sourceOf = (relPath: string): string =>
  readFileSync(resolve(process.cwd(), 'src/features/admin', relPath), 'utf8');

/** Removes line/block comments so that mentions in docs produce no hits. */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('action step field registry ⇔ Zod union', () => {
  it('every action step type has a field component', () => {
    const missing = ACTION_TYPES.filter(
      (t) => !actionStepFieldRegistry[t as ActionStepType]
    ).sort();
    expect(missing, 'step types without a field component').toEqual([]);
  });

  it('registers no component for a type outside the schema union', () => {
    const known = new Set(ACTION_TYPES);
    const extra = Object.keys(actionStepFieldRegistry)
      .filter((t) => !known.has(t))
      .sort();
    expect(extra, 'field components for unknown step types').toEqual([]);
  });
});

describe('ActionStepFields dispatches via the registry', () => {
  const code = stripComments(sourceOf('ActionStepFields.tsx'));

  it('contains no switch statement', () => {
    expect(code).not.toMatch(/\bswitch\s*\(/);
  });

  it('does not branch on a literal step type', () => {
    expect(code).not.toMatch(/\bstep\.type\s*===\s*['"]/);
  });

  it('resolves the component through actionStepFieldRegistry', () => {
    expect(code).toMatch(/actionStepFieldRegistry\[/);
  });
});
