import { describe, it, expect } from 'vitest';
import { workflowConfigSchema, normalizeWorkflowConfig } from '@morfira/zod-schemas';

/**
 * Round-trip safeguard for the new workflow step types: a graph with one new step node of each
 * kind must parse cleanly through `workflowConfigSchema` (same validation as backend + builder
 * pre-check).
 */
describe('workflow step schemas (neue Step-Typen)', () => {
  it('validates a graph containing the new step nodes', () => {
    const config = {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        {
          type: 'switch',
          id: 's1',
          position: { x: 0, y: 100 },
          field: '${vars.status}',
          cases: [{ value: 'OK', handle: 'ok' }],
          defaultHandle: 'default',
        },
        {
          type: 'transform',
          id: 't1',
          position: { x: 0, y: 200 },
          sourceKey: 'rows',
          resultKey: 'rows',
          operations: [{ op: 'limit', count: 5 }],
        },
        {
          type: 'http_request',
          id: 'h1',
          position: { x: 0, y: 300 },
          method: 'POST',
          url: 'https://example.com/${vars.id}',
        },
        {
          type: 'render_report',
          id: 'r1',
          position: { x: 0, y: 400 },
          targetAppId: 1,
          reportId: 2,
          filename: 'out.pdf',
        },
        {
          type: 'log',
          id: 'l1',
          position: { x: 0, y: 500 },
          message: 'done',
          level: 'warn',
        },
      ],
      edges: [],
    };
    const parsed = workflowConfigSchema.parse(config);
    expect(parsed.nodes).toHaveLength(6);
  });

  it('rejects a switch node without cases', () => {
    const config = {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        { type: 'switch', id: 's1', position: { x: 0, y: 100 }, field: 'x', cases: [] },
      ],
      edges: [],
    };
    expect(() => workflowConfigSchema.parse(config)).toThrow();
  });

  it('normalizeWorkflowConfig keeps a new-step graph intact', () => {
    const cfg = normalizeWorkflowConfig({
      nodes: [{ type: 'stop', id: 'x', position: { x: 0, y: 0 }, message: 'fin' }],
      edges: [],
    });
    expect(cfg.nodes[0]).toMatchObject({ type: 'stop', message: 'fin' });
  });
});
