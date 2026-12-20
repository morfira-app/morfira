import { describe, it, expect, vi, beforeEach } from 'vitest';

const createMessageMock = vi.fn();
const queryMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/builder-validate.js', () => ({
  snapshotApp: vi.fn().mockResolvedValue(null),
  validateBuiltApp: vi.fn().mockResolvedValue([]),
  findBuildIssues: vi.fn().mockReturnValue([]),
  repairInstruction: vi.fn().mockReturnValue('repair'),
}));

const { runAgent, SCHLUSS_HINWEIS } = await import('../services/ai/agent.js');
const { agentBudget } = await import('../services/ai/agent-limits.js');

const werkzeugZug = () => ({
  text: '',
  toolCalls: [{ id: 't1', name: 'list_pages', input: { appId: 203 } }],
  raw: [{ type: 'tool_use', id: 't1', name: 'list_pages', input: { appId: 203 } }],
});
const textZug = (text: string) => ({ text, toolCalls: [], raw: [{ type: 'text', text }] });

/**
 * ADR 0389 — after the budget is exhausted the assistant summarizes. Six of ten Opus runs of the
 * architecture firm demo ended at the budget; the owner got only “Budget aufgebraucht” (budget used up) and a
 * change summary, even after she had explicitly asked for a summary (A2).
 */
describe('Schlussrunde nach erschöpftem Budget', () => {
  beforeEach(() => {
    createMessageMock.mockReset();
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('holt einen letzten Zug ohne Werkzeuge und gibt seine Zusammenfassung zurück', async () => {
    const budget = agentBudget(false);
    let aufrufe = 0;
    let letzterVerlauf: Array<{ role: string; text?: string }> = [];
    createMessageMock.mockImplementation(
      (p: { messages: Array<{ role: string; text?: string }> }) => {
        aufrufe += 1;
        letzterVerlauf = [...p.messages];
        return Promise.resolve(
          aufrufe <= budget
            ? werkzeugZug()
            : textZug('Fertig: Planliste. Offen: Mängel. Bitte prüfen: Versand.')
        );
      }
    );
    const res = await runAgent([{ role: 'user', content: 'bau' }], {
      appId: 203,
      username: 'admin',
    });
    expect(aufrufe).toBe(budget + 1);
    expect(letzterVerlauf.at(-1)?.text).toBe(SCHLUSS_HINWEIS);
    expect(res.stopReason).toBe('max_iterations');
    expect(res.stopSummary).toBe(true);
    expect(res.reply).toContain('Offen: Mängel');
  });

  it('fällt auf den bisherigen Text zurück, wenn die Schlussrunde scheitert', async () => {
    const budget = agentBudget(false);
    let aufrufe = 0;
    createMessageMock.mockImplementation(() => {
      aufrufe += 1;
      return aufrufe <= budget ? Promise.resolve(werkzeugZug()) : Promise.reject(new Error('weg'));
    });
    const res = await runAgent([{ role: 'user', content: 'bau' }], {
      appId: 203,
      username: 'admin',
    });
    expect(res.stopReason).toBe('max_iterations');
    expect(res.stopSummary).toBeUndefined();
    expect(res.reply).toContain('step budget');
  });
});
