// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { reportBlockSchema, type ReportBlockType } from '@morfira/zod-schemas';

import { reportBlockFieldRegistry } from '../features/admin/report-block-fields/index.js';

/**
 * Guard for rule 15k — the counterpart to `action-step-fields.test.ts` for the report builder.
 * `ReportBlockFields.tsx` was a 933-line `switch` over 16 block types. Secured are:
 *
 *  1. **Coverage:** every type of the Zod union has a field component — otherwise the builder would show a
 *     block without a properties panel, and silently so (the registry then returns `undefined`).
 *  2. **No fallback:** the dispatcher stays free of type branches.
 *
 * The opposite direction (a component for a type outside the union) is already ruled out at
 * compile time here by the map type `TypedBlockFieldRegistry`; it is checked anyway, so that
 * a later loosening of the type does not go unnoticed.
 */

type DiscriminatedLiteralUnion = {
  options: ReadonlyArray<{ shape: { type: { value: string } } }>;
};
const BLOCK_TYPES = (reportBlockSchema as unknown as DiscriminatedLiteralUnion).options.map(
  (o) => o.shape.type.value
);

/**
 * Read the source text of an admin file — as in the action counterpart via `process.cwd()` (= the
 * frontend package Vitest runs from): under jsdom `import.meta.url` is a server-absolute
 * path, not a `file://` URL.
 */
const sourceOf = (relPath: string): string =>
  readFileSync(resolve(process.cwd(), 'src/features/admin', relPath), 'utf8');

/** Strips line/block comments so that documentation mentions do not produce hits. */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('report block field registry ⇔ Zod union', () => {
  it('every report block type has a field component', () => {
    const missing = BLOCK_TYPES.filter(
      (t) => !reportBlockFieldRegistry[t as ReportBlockType]
    ).sort();
    expect(missing, 'block types without a field component').toEqual([]);
  });

  it('registers no component for a type outside the schema union', () => {
    const known = new Set(BLOCK_TYPES);
    const extra = Object.keys(reportBlockFieldRegistry)
      .filter((t) => !known.has(t))
      .sort();
    expect(extra, 'field components for unknown block types').toEqual([]);
  });
});

describe('ReportBlockFields dispatches via the registry', () => {
  const code = stripComments(sourceOf('ReportBlockFields.tsx'));

  it('contains no switch statement', () => {
    expect(code).not.toMatch(/\bswitch\s*\(/);
  });

  it('does not branch on a literal block type', () => {
    expect(code).not.toMatch(/\bblock\.type\s*===\s*['"]/);
  });

  it('resolves the component through reportBlockFieldRegistry', () => {
    expect(code).toMatch(/reportBlockFieldRegistry\[/);
  });
});
