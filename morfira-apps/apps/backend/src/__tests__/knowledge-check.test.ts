import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import { knowledgeCheckStepSchema } from '@morfira/zod-schemas';

/**
 * The check run of the content gardener (ADR 0347, Core ADR-062): fetch open pairs from the Core,
 * have each pair judged via `llm-client.ts` (tool “urteil” (verdict) instead of free text), send the
 * verdicts back to the Core. The Core decides who may check; a failed verdict only costs its pair.
 */

const createMessage = vi.fn();
const requestHttpConnectorJson = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: (...a: unknown[]) => createMessage(...a),
  createChatMessage: vi.fn(),
}));
vi.mock('../services/http-connectors/service.js', () => ({
  requestHttpConnectorJson: (...a: unknown[]) => requestHttpConnectorJson(...a),
}));
vi.mock('../services/ai/end-user-context.js', () => ({
  endUserHeaders: () => ({ 'X-End-User': 'chef', 'X-End-User-Groups': 'admin' }),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { checkKnowledge, readVerdict } = await import('../services/ai/knowledge-check.js');
await import('../services/actions/steps-ai.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

const seite = (id: string, title: string, text: string) => ({
  note_id: `n-${id}`,
  title,
  heading: '',
  chunk_id: `c-${id}`,
  text,
  context: `Umgebung von ${title}`,
});
const kandidat = (key: string) => ({
  pair_key: key,
  a: seite(`${key}a`, 'Preise', 'Gesellenstunde 58 € netto.'),
  b: seite(`${key}b`, 'Kalkulation', 'Gesellenstunde 54 € netto.'),
});
const urteil = (input: Record<string, unknown>, truncated = false) => ({
  text: '',
  toolCalls: [{ id: 't', name: 'urteil', input }],
  raw: {},
  truncated,
  model: '@anthropic-api/claude-sonnet-5-5',
});

beforeEach(() => {
  createMessage.mockReset();
  requestHttpConnectorJson.mockReset();
});

describe('readVerdict', () => {
  const k = kandidat('k1');
  it('übersetzt die drei Ausgänge und nennt die veraltete Seite', () => {
    expect(
      readVerdict(k, { urteil: 'widerspruch', sicher: 'hoch', sache: 'x', begruendung: 'y' }, 'm')
    ).toMatchObject({ verdict: 'contradiction', chunk_a: 'c-k1a', confidence: 'hoch' });
    expect(
      readVerdict(
        k,
        { urteil: 'veraltet', veraltet: 'B', sicher: 'mittel', sache: '', begruendung: '' },
        'm'
      )
    ).toMatchObject({ verdict: 'outdated', outdated: 'b' });
    expect(
      readVerdict(
        k,
        { urteil: 'kein_widerspruch', sicher: 'hoch', sache: '', begruendung: '' },
        'm'
      )
    ).toMatchObject({ verdict: 'none' });
  });

  it('veraltet ohne Seite ist ein Widerspruch, Unbekanntes kein Urteil', () => {
    expect(readVerdict(k, { urteil: 'veraltet', sicher: 'hoch' }, 'm')?.verdict).toBe(
      'contradiction'
    );
    expect(readVerdict(k, { urteil: 'vielleicht' }, 'm')).toBeNull();
    expect(readVerdict(k, 'kein Objekt', 'm')).toBeNull();
  });
});

describe('checkKnowledge', () => {
  it('the prompt is English; subject and reason follow the given language (AP9)', async () => {
    for (const [sprache, name] of [
      ['en', 'English'],
      ['de', 'German'],
    ] as const) {
      requestHttpConnectorJson.mockReset();
      createMessage.mockReset();
      requestHttpConnectorJson
        .mockResolvedValueOnce({
          status: 200,
          json: true,
          data: { open: 1, candidates: [kandidat('k1')] },
        })
        .mockResolvedValueOnce({ status: 200, json: true, data: { stored: 1, stale: 0 } });
      createMessage.mockResolvedValueOnce(
        urteil({ urteil: 'kein_widerspruch', sicher: 'hoch', sache: '', begruendung: '' })
      );
      await checkKnowledge({ appId: 3, connectorId: 9, collection: 'wissen', limit: 1, sprache });
      const system = (createMessage.mock.calls[0]![0] as { system: string }).system;
      expect(system).toContain('Answer only through the tool "urteil".');
      expect(system).toContain(`Write "sache" and "begruendung" in ${name}.`);
    }
  });

  it('legt jedes Paar mit seiner Umgebung vor und gibt die Urteile an Core zurück', async () => {
    requestHttpConnectorJson
      .mockResolvedValueOnce({
        status: 200,
        json: true,
        data: { open: 5, truncated: false, candidates: [kandidat('k1'), kandidat('k2')] },
      })
      .mockResolvedValueOnce({ status: 200, json: true, data: { stored: 2, stale: 0 } });
    createMessage
      .mockResolvedValueOnce(
        urteil({
          urteil: 'widerspruch',
          sicher: 'hoch',
          sache: 'Stundensatz',
          begruendung: '58 gegen 54',
        })
      )
      .mockResolvedValueOnce(
        urteil({ urteil: 'kein_widerspruch', sicher: 'hoch', sache: '', begruendung: '' })
      );

    const result = await checkKnowledge({
      appId: 3,
      connectorId: 9,
      collection: 'wissen',
      limit: 10,
    });

    expect(result).toMatchObject({ checked: 2, contradiction: 1, none: 1, failed: 0, open: 3 });
    const [, , holen] = requestHttpConnectorJson.mock.calls[0]!;
    expect(holen).toMatchObject({
      path: '/api/v1/notes/contradiction-candidates?collection=wissen&limit=10',
      headers: { 'X-End-User': 'chef', 'X-End-User-Groups': 'admin' },
    });
    // The verdict comes through a tool with a schema, not as free text.
    const [params, fnKey, scope] = createMessage.mock.calls[0]!;
    expect((params as { tools: Array<{ name: string }> }).tools.map((t) => t.name)).toEqual([
      'urteil',
    ]);
    expect(JSON.stringify(params)).toContain('Umgebung von Preise');
    expect(fnKey).toBe('agent');
    expect(scope).toEqual({ appId: 3, kind: 'check' });
    const [, , speichern] = requestHttpConnectorJson.mock.calls[1]!;
    expect(speichern).toMatchObject({
      method: 'POST',
      path: '/api/v1/notes/contradiction-checks',
      body: { collection: 'wissen' },
    });
    const results = (speichern as { body: { results: Array<Record<string, unknown>> } }).body
      .results;
    expect(results.map((r) => r['verdict'])).toEqual(['contradiction', 'none']);
    expect(results[0]).toMatchObject({ pair_key: 'k1', chunk_a: 'c-k1a', chunk_b: 'c-k1b' });
  });

  it('ein abgeschnittenes oder fehlendes Urteil bleibt offen, statt geraten zu werden', async () => {
    requestHttpConnectorJson.mockResolvedValueOnce({
      status: 200,
      json: true,
      data: { open: 2, candidates: [kandidat('k1'), kandidat('k2')] },
    });
    createMessage
      .mockResolvedValueOnce(urteil({ urteil: 'widerspruch', sicher: 'hoch' }, true))
      .mockResolvedValueOnce({ text: '{"urteil":"widerspruch"}', toolCalls: [], raw: {} });

    const result = await checkKnowledge({
      appId: 3,
      connectorId: 9,
      collection: 'wissen',
      limit: 10,
    });

    expect(result).toMatchObject({ checked: 0, failed: 2, open: 2 });
    expect(requestHttpConnectorJson).toHaveBeenCalledTimes(1); // nothing to store
  });

  it('gibt Cores Absage weiter, ohne ein Modell zu fragen', async () => {
    requestHttpConnectorJson.mockResolvedValueOnce({
      status: 403,
      json: true,
      data: {
        code: 'CONTRADICTION_CHECK_FORBIDDEN',
        message: 'Auf Widersprüche prüfen lässt die Freigabe-Gruppe',
      },
    });
    await expect(
      checkKnowledge({ appId: 3, connectorId: 9, collection: 'wissen', limit: 10 })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Auf Widersprüche prüfen lässt die Freigabe-Gruppe',
    });
    expect(createMessage).not.toHaveBeenCalled();
  });

  it('kappt die Zahl der Paare je Lauf', async () => {
    requestHttpConnectorJson.mockResolvedValueOnce({
      status: 200,
      json: true,
      data: { candidates: [] },
    });
    await checkKnowledge({ appId: 3, connectorId: 9, collection: 'wissen', limit: 500 });
    expect(requestHttpConnectorJson.mock.calls[0]![2]).toMatchObject({
      path: expect.stringContaining('&limit=20'),
    });
  });
});

describe('knowledge_check als Aktionsschritt', () => {
  function makeCtx(dryRun = false): StepContext {
    const context = buildSystemContextTree({ appId: 3, username: 'chef' });
    return {
      context,
      vars: {},
      isAdmin: false,
      dryRun,
      signal: new AbortController().signal,
      client: undefined as unknown as PoolClient,
      events: [],
      notifications: [],
      artifacts: [],
      invokeStack: [1],
    };
  }

  it('fragt im Probelauf kein Modell und keinen Core', async () => {
    const step = knowledgeCheckStepSchema.parse({
      type: 'knowledge_check',
      httpConnectorId: 9,
      collection: 'wissen',
    });
    const out = await getStepHandler('knowledge_check')!(step as never, makeCtx(true));
    expect(out.output).toMatchObject({ would: 'knowledge_check', collection: 'wissen', limit: 10 });
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
    expect(createMessage).not.toHaveBeenCalled();
  });

  it('verlangt einen Connector', async () => {
    const step = knowledgeCheckStepSchema.parse({ type: 'knowledge_check', collection: 'wissen' });
    await expect(getStepHandler('knowledge_check')!(step as never, makeCtx())).rejects.toThrow(
      /HTTP connector/
    );
  });
});
