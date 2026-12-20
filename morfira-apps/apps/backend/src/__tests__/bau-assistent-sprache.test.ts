import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Mehrsprachigkeit AP9: the build prompt is English, the answer language is explicit — the person's
 * language, passed by the route (`resolveLocale(req)`), otherwise the instance language.
 */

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

const { runAgent } = await import('../services/ai/agent.js');
const { SYSTEM_PROMPT, buildSystemPrompt } = await import('../services/ai/system-prompt.js');
const { antwortIn, inhalteIn, sprachName, spracheAusKontext } =
  await import('../services/ai/antwort-sprache.js');

const { betriebsSprache } = await import('../services/texte/index.js');

const stop = (text: string) => ({ text, toolCalls: [], raw: [{ type: 'text', text }] });

beforeEach(() => {
  createMessageMock.mockReset();
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
});

async function systemBei(opts: { sprache?: string }): Promise<string> {
  createMessageMock.mockResolvedValueOnce(stop('ok'));
  await runAgent(
    [{ role: 'user', content: 'Hallo' }],
    { appId: 1, username: 'anna' },
    undefined,
    opts
  );
  return (createMessageMock.mock.calls[0]![0] as { system: string }).system;
}

describe('build assistant: the answer language follows the person', () => {
  it('names the person’s language explicitly — German', async () => {
    const system = await systemBei({ sprache: 'de' });
    expect(system.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(system).toContain('Answer in German.');
    expect(system).toContain('Write all labels and texts the user will see in German.');
    expect(system).not.toContain('English.');
  });

  it('names the person’s language explicitly — English', async () => {
    const system = await systemBei({ sprache: 'en' });
    expect(system).toContain('Answer in English.');
    expect(system).not.toContain('German.');
  });

  it('without a person the instance language applies', async () => {
    const system = await systemBei({});
    expect(system).toBe(buildSystemPrompt(betriebsSprache()));
  });

  it('the frozen prompt itself names no answer language and asks nobody to guess it', () => {
    expect(SYSTEM_PROMPT).not.toMatch(/Answer in |language of the question|German or English/);
  });
});

describe('antwort-sprache (pure)', () => {
  it('turns a language code into the prompt sentence', () => {
    expect(sprachName('de')).toBe('German');
    expect(sprachName('en-GB')).toBe('English');
    expect(sprachName('fr')).toBe('French');
    expect(sprachName('')).toBe('English');
    expect(sprachName('xx')).toBe('English');
    expect(antwortIn('de')).toBe('Answer in German.');
    expect(inhalteIn('en')).toBe('Write all labels and texts the user will see in English.');
  });

  it('takes the language of a run from sys.LOCALE, else the instance default', () => {
    expect(spracheAusKontext({ sys: { LOCALE: 'en' } } as never)).toBe('en');
    expect(spracheAusKontext({ sys: {} } as never)).toBe(betriebsSprache());
    expect(spracheAusKontext(undefined)).toBe(betriebsSprache());
  });
});
