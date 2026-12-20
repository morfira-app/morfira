import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const starteAgentMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: vi.fn() }));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));
vi.mock('../services/ai/core-agenten.js', () => ({ starteAgent: starteAgentMock }));

const { startWorkflow } = await import('../services/workflows/engine.js');

/**
 * The workflow step `agent` (ADR 0510): task and variables token-resolved to Core, structured
 * result into the variables, branching `done`/`pending` on the approvals.
 */
function primeConfig(config: unknown) {
  let stepId = 300;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.workflow/.test(text)) return { rows: [{ config }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run_step/.test(text))
      return { rows: [{ id: ++stepId }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run\b/.test(text)) return { rows: [{ id: 1 }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
}

const graph = {
  nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    { type: 'set_variable', id: 's', position: { x: 0, y: 50 }, key: 'nr', value: 'R-17' },
    {
      type: 'agent',
      id: 'n0',
      position: { x: 0, y: 100 },
      agent: 'mahnwesen',
      question: 'Prüfe Rechnung ${vars.nr}',
      variables: { ton: 'freundlich' },
      resultKey: 'mahnung',
    },
    { type: 'set_variable', id: 'n1', position: { x: 0, y: 200 }, key: 'FERTIG', value: '1' },
    { type: 'set_variable', id: 'n2', position: { x: 0, y: 300 }, key: 'WARTET', value: '1' },
  ],
  edges: [
    { id: 'e0', source: 'start', target: 's' },
    { id: 'e1', source: 's', target: 'n0' },
    { id: 'e2', source: 'n0', target: 'n1', sourceHandle: 'done' },
    { id: 'e3', source: 'n0', target: 'n2', sourceHandle: 'pending' },
  ],
};

function antwort(over: Record<string, unknown> = {}) {
  return {
    run_id: 'lauf-1',
    answer: '{"betreff":"Erinnerung","text":"Bitte zahlen."}',
    finish_reason: 'stop',
    agent_path: ['mahnwesen'],
    tool_calls: [{ tool: 'apps_query_view', arguments: {}, error: false }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    output_valid: true,
    output_error: null,
    approvals: [],
    ...over,
  };
}

describe('agent workflow step', () => {
  beforeEach(() => {
    starteAgentMock.mockReset();
  });

  it('löst Aufgabe und Variablen auf und legt das Objekt nach Ausgabe-Schema ab', async () => {
    starteAgentMock.mockResolvedValue(antwort());
    primeConfig(graph);
    const result = await startWorkflow(1, { startedBy: 'anna' });
    expect(result.status).toBe('success');
    expect(starteAgentMock).toHaveBeenCalledWith(
      'mahnwesen',
      expect.objectContaining({ question: 'Prüfe Rechnung R-17', variables: { ton: 'freundlich' } })
    );
    const m = result.vars['mahnung'] as Record<string, unknown>;
    expect(m['data']).toEqual({ betreff: 'Erinnerung', text: 'Bitte zahlen.' });
    expect(m['runId']).toBe('lauf-1');
    expect(result.vars['FERTIG']).toBe('1');
    expect(result.vars['WARTET']).toBeUndefined();
  });

  it('nimmt `pending`, wenn der Agent eine Freigabe angefragt hat', async () => {
    starteAgentMock.mockResolvedValue(
      antwort({ approvals: ['f-1'], output_valid: null, answer: 'Mahnung wartet.' })
    );
    primeConfig(graph);
    const result = await startWorkflow(1, { startedBy: 'anna' });
    expect(result.vars['WARTET']).toBe('1');
    expect(result.vars['FERTIG']).toBeUndefined();
    expect((result.vars['mahnung'] as Record<string, unknown>)['data']).toBeNull();
  });
});
