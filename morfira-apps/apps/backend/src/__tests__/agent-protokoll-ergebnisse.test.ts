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

const { runAgent } = await import('../services/ai/agent.js');

function toolUseMsg(name: string, input: unknown, id = 't1') {
  return { text: '', toolCalls: [{ id, name, input }], raw: [{ type: 'tool_use', id, name, input }] };
}
function textMsg(text: string) {
  return { text, toolCalls: [], raw: [{ type: 'text', text }] };
}

/**
 * ADR 0127, finding B18. Up to run 25 the log recorded only `name` and `input` — the agent's
 * intent, not its outcome. A loop of eight identical `layout_page` calls could
 * thus not be interpreted: whether it got the same error eight times or reported success eight times was
 * recorded nowhere. The diagnosis succeeded only by rebuilding it in code — exactly what a log is meant to spare.
 */
describe('Das Protokoll hält den Ausgang jedes Werkzeug-Aufrufs fest', () => {
  beforeEach(() => {
    createMessageMock.mockReset();
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('hält Erfolg samt Antwort fest', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 1591, slug: 'filme' }], rowCount: 1 });
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', { appId: 203 }))
      .mockResolvedValueOnce(textMsg('fertig'));

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    expect(res.toolCalls[0]).toMatchObject({ name: 'list_pages', ok: true });
    expect(res.toolCalls[0]?.result).toContain('filme');
  });

  it('hält den Fehler fest, den der Agent gelesen hat', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('gibt_es_nicht', {}))
      .mockResolvedValueOnce(textMsg('fertig'));

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    expect(res.toolCalls[0]?.ok).toBe(false);
    expect(res.toolCalls[0]?.error).toContain('gibt_es_nicht');
    expect(res.toolCalls[0]).not.toHaveProperty('result');
  });

  it('kürzt lange Antworten und sagt, dass gekürzt wurde', async () => {
    // A log that stores every response in full becomes a problem itself:
    // `get_app_overview` returns kilobytes, and that per call and run.
    const viele = Array.from({ length: 400 }, (_, i) => ({ id: i, slug: `seite-${i}` }));
    queryMock.mockResolvedValue({ rows: viele, rowCount: viele.length });
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', { appId: 203 }))
      .mockResolvedValueOnce(textMsg('fertig'));

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    const result = res.toolCalls[0]?.result ?? '';
    expect(result.length).toBeLessThan(500);
    expect(result).toMatch(/… \(\d+ Zeichen\)$/);
  });

  it('reicht das tatsächlich verwendete Modell durch — auch wenn niemand es gewählt hat', async () => {
    // Finding B22: `model` stayed empty in all 25 runs, because the column took only an explicit
    // choice by the user. The model of the default chain is known only to `createMessage`.
    createMessageMock.mockResolvedValueOnce({ ...textMsg('fertig'), model: 'claude-sonnet-5' });

    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });

    expect(res.model).toBe('claude-sonnet-5');
  });

  it('kommt ohne Modell-Angabe des Treibers aus', async () => {
    createMessageMock.mockResolvedValueOnce(textMsg('fertig'));
    const res = await runAgent([{ role: 'user', content: 'x' }], { appId: 203, username: 'admin' });
    expect(res.model).toBeUndefined();
  });
});
