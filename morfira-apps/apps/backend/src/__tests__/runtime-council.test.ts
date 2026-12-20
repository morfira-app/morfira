import { describe, it, expect, vi, beforeEach } from 'vitest';

const createChatMessageMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/llm-client.js', () => ({ createChatMessage: createChatMessageMock }));

const { runCouncil } = await import('../services/ai/council.js');

/** The runtime council behind the `council` page element (ADR 0090). */
describe('runCouncil (runtime element)', () => {
  beforeEach(() => createChatMessageMock.mockReset());

  it('nimmt die Frage als Text — ein eingesetzter Wert wird nicht nachgelöst (ADR 0184)', async () => {
    createChatMessageMock.mockResolvedValue({
      text: 'Antwort.',
      council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
    });

    // The browser has already resolved the template; whatever still contains `${…}` was typed by someone.
    await runCouncil({
      question: 'Was haltet ihr von ${params.thema}?',
      model: '@core/rat',
      appId: 7,
      sprache: 'de',
    });

    const [params] = createChatMessageMock.mock.calls[0] as [{ messages: { content: string }[] }];
    expect(params.messages[0]?.content).toBe('Was haltet ihr von ${params.thema}?');
  });

  it('passes the app scope so an app-owned LLM connection wins', async () => {
    createChatMessageMock.mockResolvedValue({
      text: 'x',
      council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
    });

    await runCouncil({ question: 'Frage?', model: '@core/rat', appId: 7, sprache: 'de' });

    // Plus the kind for the usage record (ADR 0180).
    expect(createChatMessageMock.mock.calls[0]?.[2]).toEqual({ appId: 7, kind: 'council' });
  });

  it('rejects a model that is not a council instead of showing a one-voice comparison', async () => {
    createChatMessageMock.mockResolvedValue({ text: 'Nur Prosa.' });

    await expect(
      runCouncil({ question: 'Frage?', model: '@core/normal', appId: 7, sprache: 'de' })
    ).rejects.toMatchObject({ code: 'AI_NO_COUNCIL_RESULT', statusCode: 502 });
  });

  it('answers in the language of the person who asks (Mehrsprachigkeit AP9)', async () => {
    const council = { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] };
    createChatMessageMock.mockResolvedValue({ text: 'x', council });

    await runCouncil({ question: 'Frage?', model: '@core/rat', appId: 7, sprache: 'de' });
    await runCouncil({
      question: 'Question?',
      model: '@core/rat',
      appId: 7,
      sprache: 'en',
      systemPrompt: 'Weigh costs and risks.',
    });

    const system = (i: number) =>
      (createChatMessageMock.mock.calls[i]?.[0] as { system: string }).system;
    expect(system(0)).toBe('Answer the question put to the council. Answer in German.');
    // An admin's own prompt keeps its wording; the language comes below it as a default.
    expect(system(1)).toBe(
      'Weigh costs and risks.\n\nUnless the instructions above name another language, answer in English.'
    );
  });

  it('keeps the structure a page element needs', async () => {
    createChatMessageMock.mockResolvedValue({
      text: 'Zusammengeführt.',
      council: {
        turns: [
          { memberId: 'a', label: 'A', round: 1, content: 'Erste Stimme.' },
          { memberId: 'b', label: 'B', round: 1, error: 'MODEL_NOT_FOUND: weg' },
        ],
        synthesis: 'Zusammengeführt.',
        agreements: ['Punkt eins'],
        disagreements: [],
        stances: { a: 'zustimmend' },
        consensus: 1,
        failed: ['b'],
      },
    });

    const out = await runCouncil({
      question: 'Frage?',
      model: '@core/rat',
      appId: 7,
      sprache: 'de',
    });

    expect(out.council.consensus).toBe(1);
    expect(out.council.failed).toEqual(['b']);
    // The failure is kept as a turn — the view should show it, not conceal it.
    expect(out.council.turns).toHaveLength(2);
  });
});
