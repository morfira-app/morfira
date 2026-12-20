import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0409 (physio demo PH1/PH2): a build turn worked for four minutes, created an app and tables — and
 * ended with `502 AI_PII_UNRESOLVED`. Answer, log, thread and checkpoint were gone. Two rules:
 * an invented placeholder gets a follow-up question; an error in the middle of the run ends it with what
 * has been produced.
 */
const createMessageMock = vi.fn();
const queryMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { runAgent, buildErrorStoppedReply, PLATZHALTER_ERFUNDEN_HINWEIS } =
  await import('../services/ai/agent.js');
const { AppError } = await import('../middleware/error-handler.js');

function toolUseMsg(name: string, input: unknown, id = 't1') {
  return {
    text: '',
    toolCalls: [{ id, name, input }],
    raw: [{ type: 'tool_use', id, name, input }],
  };
}
function textMsg(text: string) {
  return { text, toolCalls: [], raw: [{ type: 'text', text }] };
}
const erfunden = () =>
  new AppError(502, 'AI_PII_UNRESOLVED', 'Die Antwort des Modells enthält einen Platzhalter …');

beforeEach(() => {
  createMessageMock.mockReset();
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('Erfundener Platzhalter (PH1)', () => {
  it('verwirft den Zug, sagt dem Modell warum und macht weiter', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', {}))
      .mockRejectedValueOnce(erfunden())
      .mockResolvedValueOnce(textMsg('Fertig.'));
    const r = await runAgent([{ role: 'user', content: 'Bau mir eine Praxis-App' }], {
      appId: 1,
      username: 'admin',
    });
    expect(r.reply).toBe('Fertig.');
    expect(r.stopReason).toBeUndefined();
    // The third call carries the follow-up question as the last message — where the model continues writing.
    const texte = (n: number) =>
      (createMessageMock.mock.calls[n]![0] as { messages: Array<{ text?: string }> }).messages.map(
        (m) => m.text
      );
    expect(texte(2)).toContain(PLATZHALTER_ERFUNDEN_HINWEIS);
    // The discarded turn is not in the history: the tool results are followed by the follow-up question.
    expect(texte(2).filter((t) => t === PLATZHALTER_ERFUNDEN_HINWEIS)).toHaveLength(1);
  });

  it('nennt im Hinweis keinen Klammerausdruck — ein zitiertes Beispiel wäre wieder unbekannt', () => {
    expect(PLATZHALTER_ERFUNDEN_HINWEIS).not.toMatch(/[⟦⟧]/);
  });

  it('fragt nicht endlos nach: Beim dritten Mal endet der Lauf mit seinem Stand', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', {}))
      .mockRejectedValueOnce(erfunden())
      .mockRejectedValueOnce(erfunden())
      .mockRejectedValueOnce(erfunden());
    const r = await runAgent([{ role: 'user', content: 'x' }], { appId: 1, username: 'admin' });
    expect(r.stopReason).toBe('error');
    expect(r.stopError).toContain('Platzhalter');
    expect(r.toolCalls.map((c) => c.name)).toEqual(['list_pages']);
  });
});

describe('Fehler mitten im Lauf (PH2)', () => {
  it('endet mit Protokoll und Grund, statt den Stand zu verlieren', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUseMsg('list_pages', {}))
      .mockRejectedValueOnce(new Error('fetch failed'));
    const r = await runAgent([{ role: 'user', content: 'x' }], { appId: 1, username: 'admin' });
    expect(r.stopReason).toBe('error');
    expect(r.stopError).toBe('fetch failed');
    expect(r.toolCalls).toHaveLength(1);
    expect(r.iterations).toBe(1);
    expect(r.reply).toContain('fetch failed');
  });

  it('wirft weiter, solange noch nichts geschah — dann ist der Fehler die Antwort', async () => {
    createMessageMock.mockRejectedValueOnce(new Error('fetch failed'));
    await expect(
      runAgent([{ role: 'user', content: 'x' }], { appId: 1, username: 'admin' })
    ).rejects.toThrow('fetch failed');
  });

  it('die Textfassung nennt Grund, Stand und den Weg weiter', () => {
    const reply = buildErrorStoppedReply(
      [
        { name: 'create_app', input: {}, ok: true },
        { name: 'define_collection', input: {}, ok: true },
        { name: 'define_collection', input: {}, ok: false },
      ],
      'Netz weg.'
    );
    expect(reply).toContain('Netz weg.');
    // All successful calls — create_app and define_collection do not belong to the page build,
    // and run 946 would otherwise have reported “nothing changed”.
    expect(reply).toContain('create_app, define_collection (2 successful)');
    expect(reply).toMatch(/continue/);
    expect(reply).toMatch(/checkpoint/);
  });
});
