// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { actionConfigSchema } from '@morfira/zod-schemas';
import { firstConfigIssue } from '../validate-graph.js';

const start = { type: 'start', id: 'start', position: { x: 0, y: 0 } };

describe('firstConfigIssue', () => {
  it('returns null for a valid config', () => {
    const config = {
      nodes: [
        start,
        {
          type: 'set_variable',
          onError: 'abort',
          key: 'k',
          value: 'v',
          id: 'n1',
          position: { x: 0, y: 1 },
        },
      ],
      edges: [],
    };
    expect(firstConfigIssue(actionConfigSchema, config)).toBeNull();
  });

  it('reports the field path of a missing required field', () => {
    const config = {
      nodes: [
        start,
        {
          type: 'set_variable',
          onError: 'abort',
          key: '',
          value: '',
          id: 'n1',
          position: { x: 0, y: 1 },
        },
      ],
      edges: [],
    };
    const issue = firstConfigIssue(actionConfigSchema, config);
    expect(issue).toContain('nodes.1.key');
  });
});
