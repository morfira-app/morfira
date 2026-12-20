import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const createChatMessageMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: vi.fn() }));
vi.mock('../services/ai/llm-client.js', () => ({ createChatMessage: createChatMessageMock }));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));

const { startWorkflow } = await import('../services/workflows/engine.js');

/**
 * The `council` workflow step (Core ADR-020). What is checked is what distinguishes it from an
 * expensive `ai_completion`: that it extracts the structure of the run and branches on it **the
 * right way round**.
 */
function primeConfig(config: unknown) {
  let stepId = 200;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.workflow/.test(text)) return { rows: [{ config }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run_step/.test(text))
      return { rows: [{ id: ++stepId }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run\b/.test(text)) return { rows: [{ id: 1 }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
}

/** A council result, as Core's gateway reports it. */
function councilReply(overrides: Record<string, unknown> = {}) {
  return {
    text: 'Zusammengeführte Antwort.',
    council: {
      processType: 'parallel',
      roundsRun: 1,
      turns: [
        { memberId: 'skeptiker', label: 'Skeptiker', round: 1, content: 'Ich zweifle.' },
        { memberId: 'optimist', label: 'Optimist', round: 1, content: 'Ich sehe Chancen.' },
        { memberId: '__synthesis__', label: 'Synthese', round: 1, content: '{…}' },
      ],
      synthesis: 'Zusammengeführte Antwort.',
      agreements: ['Der Zeitplan ist knapp.'],
      disagreements: ['Ob das Budget reicht.'],
      stances: { skeptiker: 'zustimmend', optimist: 'zustimmend' },
      consensus: 1.0,
      failed: [],
      budget: { tokensIn: 30, tokensOut: 12, cost: 0.01 },
      ...overrides,
    },
  };
}

/** Graph: council → on consensus to n1, on dissent to n2. */
function councilGraph(extra: Record<string, unknown> = {}) {
  return {
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      {
        type: 'council',
        id: 'n0',
        position: { x: 0, y: 100 },
        question: 'Sollen wir?',
        model: '@core/rat',
        resultKey: 'rat',
        ...extra,
      },
      { type: 'set_variable', id: 'n1', position: { x: 0, y: 200 }, key: 'EINIG', value: '1' },
      { type: 'set_variable', id: 'n2', position: { x: 0, y: 300 }, key: 'UNEINIG', value: '1' },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'n0' },
      { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'consensus' },
      { id: 'e2', source: 'n0', target: 'n2', sourceHandle: 'dissent' },
    ],
  };
}

const run = () => startWorkflow(1, { startedBy: 'admin' });

describe('council workflow step', () => {
  beforeEach(() => {
    createChatMessageMock.mockReset();
  });

  it('writes the whole structure to vars, not just the text', async () => {
    createChatMessageMock.mockResolvedValue(councilReply());
    primeConfig(councilGraph());

    const result = await run();

    expect(result.status).toBe('success');
    const rat = result.vars['rat'] as Record<string, unknown>;
    expect(rat['synthesis']).toBe('Zusammengeführte Antwort.');
    expect(rat['consensus']).toBe(1);
    expect(rat['agreements']).toEqual(['Der Zeitplan ist knapp.']);
    // The synthesis is not a voice — it does not belong among the members.
    expect(rat['byMember']).toEqual({
      skeptiker: 'Ich zweifle.',
      optimist: 'Ich sehe Chancen.',
    });
  });

  it('takes the consensus edge at or above the threshold', async () => {
    createChatMessageMock.mockResolvedValue(councilReply({ consensus: 0.75 }));
    primeConfig(councilGraph({ consensusThreshold: 0.7 }));

    const result = await run();

    expect(result.vars['EINIG']).toBe('1');
    expect(result.vars['UNEINIG']).toBeUndefined();
  });

  it('takes the dissent edge below the threshold', async () => {
    createChatMessageMock.mockResolvedValue(councilReply({ consensus: 0.5 }));
    primeConfig(councilGraph({ consensusThreshold: 0.7 }));

    const result = await run();

    expect(result.vars['UNEINIG']).toBe('1');
    expect(result.vars['EINIG']).toBeUndefined();
  });

  it('treats an unmeasurable consensus as dissent, not as agreement', async () => {
    // `null` means "no stance could be assigned" — when in doubt a human decides, and that is
    // exactly why an approval step usually hangs on the dissent output. If `null` passed as
    // consensus here, the workflow would silently continue on every unclear deliberation.
    createChatMessageMock.mockResolvedValue(councilReply({ consensus: null }));
    primeConfig(councilGraph({ consensusThreshold: 0.7 }));

    const result = await run();

    expect(result.vars['UNEINIG']).toBe('1');
    expect((result.vars['rat'] as Record<string, unknown>)['consensus']).toBeNull();
  });

  it('keeps a partial council: failed members are reported, not fatal', async () => {
    createChatMessageMock.mockResolvedValue(
      councilReply({ failed: ['jurist'], consensus: 0.8, stoppedReason: null })
    );
    primeConfig(councilGraph({ consensusThreshold: 0.7 }));

    const result = await run();

    expect(result.status).toBe('success');
    expect((result.vars['rat'] as Record<string, unknown>)['failed']).toEqual(['jurist']);
    expect(result.vars['EINIG']).toBe('1');
  });

  it('fails loudly when the chosen model is not a council', async () => {
    // Whoever builds a council step and picks an ordinary model gets a notice instead of silently
    // only text — otherwise the step would be an expensive ai_completion whose branching would always
    // take the same output.
    createChatMessageMock.mockResolvedValue({ text: 'Nur Prosa, keine Struktur.' });
    primeConfig(councilGraph());

    const result = await run();

    expect(result.status).toBe('error');
    expect(result.error).toContain('returned no council result');
  });
});
