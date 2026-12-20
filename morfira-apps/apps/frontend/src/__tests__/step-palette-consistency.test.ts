// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { actionStepSchema, workflowStepSchema } from '@morfira/zod-schemas';
import { STEP_TYPES } from '../features/admin/action-steps.js';
import { WF_STEP_TYPES } from '../features/admin/workflow-steps.js';

/**
 * Drift guard (consistency): the editor palettes `STEP_TYPES`/`WF_STEP_TYPES` must match the
 * respective Zod step union **exactly**. The Zod union (`@morfira/zod-schemas`) is the single source of truth
 * about the set of step types; a new step in the schema without a palette entry (or vice versa) makes
 * this test fail — instead of only being noticed in the builder. (Cf. engine-dispatch.test.ts for the
 * dispatch mechanism.)
 */

type DiscriminatedLiteralUnion = {
  options: ReadonlyArray<{ shape: { type: { value: string } } }>;
};

const unionLiterals = (s: DiscriminatedLiteralUnion): string[] =>
  s.options.map((o) => o.shape.type.value);

function assertSameSet(palette: readonly string[], union: readonly string[]): void {
  const inUnion = new Set(union);
  const inPalette = new Set(palette);
  const missingFromPalette = union.filter((t) => !inPalette.has(t)).sort();
  const extraInPalette = palette.filter((t) => !inUnion.has(t)).sort();
  expect(missingFromPalette, 'schema step types missing from the editor palette').toEqual([]);
  expect(extraInPalette, 'editor palette offers a step type that is not in the schema').toEqual([]);
}

describe('step editor palette ⇔ Zod schema union (drift guard)', () => {
  it('action STEP_TYPES matches the actionStepSchema union exactly', () => {
    assertSameSet(
      STEP_TYPES,
      unionLiterals(actionStepSchema as unknown as DiscriminatedLiteralUnion)
    );
  });

  it('workflow WF_STEP_TYPES matches the workflowStepSchema union exactly', () => {
    assertSameSet(
      WF_STEP_TYPES,
      unionLiterals(workflowStepSchema as unknown as DiscriminatedLiteralUnion)
    );
  });
});
