import { describe, it, expect } from 'vitest';
import {
  suggestAiStepReplacements,
  stepsFromGraphConfig,
} from '../services/ai/replacement-advisor.js';

describe('suggestAiStepReplacements', () => {
  it('maps manual step types to their ai_* counterparts', () => {
    const out = suggestAiStepReplacements([
      { type: 'condition' },
      { type: 'transform' },
      { type: 'aggregate' },
    ]);
    const pairs = out.map((s) => `${s.fromType}->${s.toType}`);
    expect(pairs).toContain('condition->ai_condition');
    expect(pairs).toContain('transform->ai_classify');
    expect(pairs).toContain('transform->ai_extract');
    expect(pairs).toContain('aggregate->ai_summarize');
  });

  it('ignores step types without a known ai replacement', () => {
    expect(suggestAiStepReplacements([{ type: 'http_request' }, { type: 'log' }])).toEqual([]);
  });

  it('carries the node id through for UI marking', () => {
    const out = suggestAiStepReplacements([{ type: 'condition', id: 'n7' }]);
    expect(out).toHaveLength(1);
    expect(out[0]!.nodeId).toBe('n7');
  });

  it('omits nodeId when no id is given (exactOptionalPropertyTypes)', () => {
    const out = suggestAiStepReplacements([{ type: 'condition' }]);
    expect('nodeId' in out[0]!).toBe(false);
  });
});

describe('stepsFromGraphConfig', () => {
  it('extracts type+id from a normalized { nodes } graph and skips malformed nodes', () => {
    const steps = stepsFromGraphConfig({
      nodes: [
        { id: 'a', type: 'condition' },
        { id: 'b', type: 'transform' },
        { id: 'c' }, // no type → skipped
        null, // malformed → skipped
        'x', // not an object → skipped
      ],
      edges: [],
    });
    expect(steps).toEqual([
      { id: 'a', type: 'condition' },
      { id: 'b', type: 'transform' },
    ]);
  });

  it('also reads the legacy { steps } form', () => {
    expect(stepsFromGraphConfig({ steps: [{ type: 'aggregate' }] })).toEqual([{ type: 'aggregate' }]);
  });

  it('returns [] for configs without a nodes/steps array', () => {
    expect(stepsFromGraphConfig({})).toEqual([]);
    expect(stepsFromGraphConfig(null)).toEqual([]);
    expect(stepsFromGraphConfig({ nodes: 'nope' })).toEqual([]);
  });
});
