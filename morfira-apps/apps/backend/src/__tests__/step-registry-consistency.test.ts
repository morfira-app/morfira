import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';

import { CLAUDE_MD_PFAD, OEFFENTLICHER_STAND } from './helpers/oeffentlicher-stand.js';
import {
  actionStepSchema,
  workflowStepSchema,
  type ActionStepType,
  type WorkflowStepType,
} from '@morfira/zod-schemas';

/**
 * Drift guard (consistency). The Zod step union is the **single truth** about the set of
 * step types. This test secures two drift classes that were previously only convention:
 *  1. **Registry coverage:** every schema step type has a registered handler (otherwise a
 *     valid step would run into the void). The reverse direction is already type-enforced by `registerStep`/`registerWorkflowStep`
 *     (you cannot register a type outside the union).
 *  2. **Doc number:** the “NN step types” number maintained in CLAUDE.md in the seam table matches
 *     the union size — exactly the drift that previously went unnoticed here (32 vs. 34).
 */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/engine.js'); // registers all action step handlers (side effect)
await import('../services/workflows/engine.js'); // registers all workflow step handlers (side effect)
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');

type DiscriminatedLiteralUnion = {
  options: ReadonlyArray<{ shape: { type: { value: string } } }>;
};
const unionLiterals = (s: DiscriminatedLiteralUnion): string[] =>
  s.options.map((o) => o.shape.type.value);

const ACTION_TYPES = unionLiterals(actionStepSchema as unknown as DiscriminatedLiteralUnion);
const WORKFLOW_TYPES = unionLiterals(workflowStepSchema as unknown as DiscriminatedLiteralUnion);

// In the published state CLAUDE.md is missing: the doc-number checks are dropped, the drift guards stay.
const CLAUDE_MD = OEFFENTLICHER_STAND ? '' : readFileSync(CLAUDE_MD_PFAD, 'utf8');
const docCount = (rowLabel: string): number => {
  const row = CLAUDE_MD.split('\n').find((l) => l.includes(rowLabel) && l.includes('Step-Typen'));
  const match = row?.match(/(\d+)\s+Step-Typen/);
  return match ? Number(match[1]) : -1;
};

describe('action step registry ⇔ Zod union (drift guard)', () => {
  it('every action step type in the schema has a registered handler', () => {
    const missing = ACTION_TYPES.filter((t) => !getStepHandler(t as ActionStepType)).sort();
    expect(missing, 'action step types without a registered handler').toEqual([]);
  });

  it.skipIf(OEFFENTLICHER_STAND)('CLAUDE.md states the correct action step count', () => {
    expect(docCount('Action-Step-Typ')).toBe(ACTION_TYPES.length);
  });
});

describe('workflow step registry ⇔ Zod union (drift guard)', () => {
  it('every workflow step type in the schema has a registered handler', () => {
    const missing = WORKFLOW_TYPES.filter(
      (t) => !getWorkflowStepHandler(t as WorkflowStepType)
    ).sort();
    expect(missing, 'workflow step types without a registered handler').toEqual([]);
  });

  it.skipIf(OEFFENTLICHER_STAND)('CLAUDE.md states the correct workflow step count', () => {
    expect(docCount('Workflow-Step-Typ')).toBe(WORKFLOW_TYPES.length);
  });
});
