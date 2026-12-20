import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import type { Request, Response } from 'express';

/**
 * A dry run against a Core that does not know dry runs (Apps ADR 0595, Core ADR-114).
 *
 * The danger: such a Core ignores an unknown field in the body and runs **for real** — the person
 * asked for a rehearsal and got a dunning run. Therefore the switch is the path. This test talks
 * to the real bridge client over a stubbed `fetch` and pins what leaves the server: the path, a
 * body without the switch, and a plain refusal when the Core answers 404.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/llm-connections.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/llm-connections.js')>()),
  listLlmConnections: vi.fn(async () => [{ id: 1 }]),
  buildProviderConfig: vi.fn(async () => ({ baseUrl: 'http://core.test/v1', apiKey: 'k' })),
}));
vi.mock('../services/ai/core-status.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/core-status.js')>()),
  findCoreConnection: vi.fn((liste: unknown[]) => liste[0]),
}));
vi.mock('../services/texte/index.js', async (orig) => ({
  ...(await orig<typeof import('../services/texte/index.js')>()),
  spracheVon: vi.fn(async () => 'de'),
}));
vi.mock('../services/ai/ai-budget.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/ai-budget.js')>()),
  assertWithinAiBudget: vi.fn(async () => undefined),
}));
const gebucht = vi.fn(async (_zeile: Record<string, unknown>) => undefined);
vi.mock('../services/ai/ai-usage.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/ai-usage.js')>()),
  recordAiUsage: gebucht,
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterAll(() => vi.unstubAllGlobals());

const { starteAgent } = await import('../services/ai/core-agenten.js');
const { streamWeiterreichen } = await import('../services/ai/agenten-strom.js');

const antwort = (status: number, body: unknown) =>
  ({
    ok: status < 400,
    status,
    text: async () => JSON.stringify(body),
    body: null,
  }) as unknown as globalThis.Response;
const ERGEBNIS = { run_id: 'r1', answer: 'ok', usage: { total_tokens: 3 }, dry_run: true };
/** What an older Core answers on a path it does not know. */
const UNBEKANNT = antwort(404, { detail: 'Not Found' });

const aufruf = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
  return { url, body: JSON.parse(init.body) as Record<string, unknown> };
};
const start = { question: 'Mahnlauf', person: 'anna', appId: 3 };
const req = { auth: { username: 'anna' }, on: vi.fn() } as unknown as Request;
const res = {
  status: vi.fn(),
  setHeader: vi.fn(),
  flushHeaders: vi.fn(),
  write: vi.fn(),
  end: vi.fn(),
} as unknown as Response;

beforeEach(() => {
  fetchMock.mockReset();
  gebucht.mockClear();
});

describe('starting a run and waiting', () => {
  it('a dry run goes to its own path, and the body does not carry the switch', async () => {
    fetchMock.mockResolvedValue(antwort(200, ERGEBNIS));
    await starteAgent('mahnwesen', { ...start, dryRun: true });
    expect(aufruf().url).toBe('http://core.test/v1/morfira/agents/mahnwesen/dry-run');
    expect(aufruf().body).toEqual({ question: 'Mahnlauf', variables: {}, mode: 'wait' });
  });

  it('an ordinary run goes where it always went', async () => {
    fetchMock.mockResolvedValue(antwort(200, ERGEBNIS));
    await starteAgent('mahnwesen', start);
    expect(aufruf().url).toBe('http://core.test/v1/morfira/agents/mahnwesen/run');
  });

  it('an older Core gets no run at all — and the person is told why', async () => {
    fetchMock.mockResolvedValue(UNBEKANNT);
    await expect(starteAgent('mahnwesen', { ...start, dryRun: true })).rejects.toMatchObject({
      statusCode: 409,
      code: 'CORE_OUTDATED',
      messageKey: 'serverErrors.coreAgenten.noDryRun',
    });
    // One request, to the path of the dry run — nothing fell back to a real run.
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      'http://core.test/v1/morfira/agents/mahnwesen/dry-run',
    ]);
  });

  it('an unknown agent stays an unknown agent', async () => {
    fetchMock.mockResolvedValue(antwort(404, { code: 'AGENT_NOT_FOUND', message: 'not found' }));
    await expect(starteAgent('mahnwesen', { ...start, dryRun: true })).rejects.toMatchObject({
      statusCode: 404,
      code: 'CORE_AGENT_ERROR',
    });
  });
});

describe('starting a run as a stream', () => {
  const lauf = { question: 'Mahnlauf', variables: {} };

  it('a dry run goes to its own path, and the body does not carry the switch', async () => {
    fetchMock.mockResolvedValue(UNBEKANNT);
    await expect(
      streamWeiterreichen(req, res, 'mahnwesen', { ...lauf, probe: true }, 3)
    ).rejects.toBeDefined();
    expect(aufruf().url).toBe('http://core.test/v1/morfira/agents/mahnwesen/dry-run');
    expect(aufruf().body).toEqual({ question: 'Mahnlauf', variables: {}, mode: 'stream' });
  });

  it('an older Core gets no run at all', async () => {
    fetchMock.mockResolvedValue(UNBEKANNT);
    await expect(
      streamWeiterreichen(req, res, 'mahnwesen', { ...lauf, probe: true }, 3)
    ).rejects.toMatchObject({ statusCode: 409, code: 'CORE_OUTDATED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.write).not.toHaveBeenCalled();
  });

  it('an ordinary run goes where it always went', async () => {
    fetchMock.mockResolvedValue(UNBEKANNT);
    await expect(streamWeiterreichen(req, res, 'mahnwesen', lauf, 3)).rejects.toMatchObject({
      code: 'CORE_AGENT_ERROR',
    });
    expect(aufruf().url).toBe('http://core.test/v1/morfira/agents/mahnwesen/run');
  });
});
