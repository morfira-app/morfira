import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard for ADR 0180: **one counting point** for every model call.
 *
 * What is tested is the facade itself — with a mirrored provider instead of a real model and a
 * mocked database whose writes are read back:
 *
 *  - (a) No provider is called around `llm-client.ts` (source-text check). A second entry point
 *    would be a quota that does not count — the core pattern of the project analysis.
 *  - Every call writes **exactly one** row, even if it fails.
 *  - (d) A stream with and without reported usage; the estimate is flagged.
 *  - (e) The costs that OpenRouter reports arrive in the record — including `include_usage`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
await import('../services/ai/providers/openai-compatible.js');
const { createChatMessage, createChatStream, createMessage, probeLlmConnection } =
  await import('../services/ai/llm-client.js');
const { runWithCostBearer, runInAiRun } = await import('../services/ai/cost-bearer.js');
const { runAgent } = await import('../services/ai/agent.js');
const { AppError } = await import('../middleware/error-handler.js');
const { aiUsageWriteFailures, resetAiUsageWriteFailures } =
  await import('../services/ai/ai-usage.js');
type LlmChatResult = import('../services/ai/providers/types.js').LlmChatResult;
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;
type LlmScope = import('../services/ai/llm-client.js').LlmScope;

// ── The mirrored provider: does what the test tells it to ────────────────────────────────────
let chatAntwort: () => Promise<LlmChatResult> = async () => ({ text: 'ok' });
let streamAblauf: (onDelta: (t: string) => void) => Promise<LlmChatResult> = async (d) => {
  d('ok');
  return { text: 'ok' };
};
let agentTurns: LlmAgentTurn[] = [];

registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () =>
      agentTurns.shift() ?? {
        text: 'fertig',
        toolCalls: [],
        raw: {},
        usage: { inputTokens: 5, outputTokens: 1 },
      },
    createChatMessage: () => chatAntwort(),
    createChatStream: (_p, onDelta) => streamAblauf(onDelta),
  }),
  { needsBaseUrl: false, canListModels: false }
);

function verbindung(provider: string, config: Record<string, unknown> = {}) {
  return {
    id: 1,
    app_id: null,
    name: provider,
    slug: provider === 'spiegel' ? 'spiegel' : 'router',
    provider,
    config: { defaultModel: 'modell-x', ...config },
    secret_ref: null,
    is_active: true,
  };
}
let verbindungen = [verbindung('spiegel')];

interface Zeile {
  bearer: string;
  appId: number | null;
  kind: string;
  runId: number | null;
  actionId: number | null;
  workflowId: number | null;
  model: string | null;
  connectionSlug: string | null;
  inputTokens: number;
  outputTokens: number;
  estimated: boolean;
  cost: number | null;
  currency: string | null;
  ok: boolean;
  errorCode: string | null;
}

/** The `INSERT INTO app.ai_usage` calls as readable rows. */
function zeilen(): Zeile[] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => {
      const v = p as unknown[];
      return {
        bearer: v[0] as string,
        appId: v[1] as number | null,
        kind: v[2] as string,
        runId: v[3] as number | null,
        actionId: v[4] as number | null,
        workflowId: v[5] as number | null,
        model: v[6] as string | null,
        connectionSlug: v[7] as string | null,
        inputTokens: v[8] as number,
        outputTokens: v[9] as number,
        estimated: v[10] as boolean,
        cost: v[11] as number | null,
        currency: v[12] as string | null,
        ok: v[14] as boolean,
        errorCode: v[15] as string | null,
      };
    });
}

let usageSchreibenScheitert = false;

beforeEach(() => {
  verbindungen = [verbindung('spiegel')];
  chatAntwort = async () => ({ text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } });
  streamAblauf = async (d) => {
    d('ok');
    return { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
  };
  agentTurns = [];
  usageSchreibenScheitert = false;
  resetAiUsageWriteFailures();
  fetchMock.mockReset();
  queryMock.mockReset().mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('INSERT INTO app.ai_usage')) {
      return usageSchreibenScheitert
        ? Promise.reject(new Error('relation "app.ai_usage" does not exist'))
        : Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes('llm_connection')) {
      const slug = params?.[0];
      const rows =
        typeof slug === 'string' ? verbindungen.filter((c) => c.slug === slug) : verbindungen;
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const CHAT: LlmScope = { kind: 'chat' };
const frage = (system: string, text: string) => ({
  system,
  messages: [{ role: 'user' as const, content: text }],
});

// ── (a) Kein Provider-Aufruf an der Fassade vorbei ─────────────────────────────────────────────
const SRC = resolve(import.meta.dirname, '..');

function quelldateien(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') quelldateien(pfad, out);
    } else if (name.endsWith('.ts')) out.push(pfad);
  }
  return out;
}

/** Comments removed — a guard that trips over running text gets switched off. */
function ohneKommentare(quelle: string): string {
  return quelle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('eine Zählstelle: kein Modellaufruf an llm-client.ts vorbei (ADR 0180)', () => {
  const dateien = quelldateien(SRC).map((p) => ({
    rel: relative(SRC, p).replaceAll('\\', '/'),
    quelle: ohneKommentare(readFileSync(p, 'utf8')),
  }));

  it('die Modell-Methoden eines Providers ruft nur die Fassade', () => {
    const aufruf = /\.\s*(createAgentMessage|createChatMessage|createChatStream)\s*\(/;
    const treffer = dateien.filter((d) => aufruf.test(d.quelle)).map((d) => d.rel);
    expect(treffer).toEqual(['services/ai/llm-client.ts']);
  });

  it('einen Provider bauen oder auflösen darf nur die Fassade und die Verbindungsschicht', () => {
    const bauen = /\b(instantiate|resolveLlm|createLlmProvider)\s*\(/;
    const erlaubt = new Set([
      'services/ai/llm-client.ts',
      'services/ai/llm-connections.ts',
      'services/ai/providers/registry.ts',
    ]);
    const fremd = dateien.filter((d) => bauen.test(d.quelle) && !erlaubt.has(d.rel));
    expect(fremd.map((d) => d.rel)).toEqual([]);
  });

  it('die Art eines Aufrufs ist Pflicht — ohne sie kompiliert kein Aufrufer', () => {
    // Never executed: `pnpm typecheck` does the check. If `kind` became optional, the compiler would
    // flag the unused directive — the guard would fall over before a call without a kind slips through.
    const nieAusgefuehrt = () =>
      // @ts-expect-error — `kind` is missing
      createChatMessage(frage('s', 'x'), undefined, {});
    expect(typeof nieAusgefuehrt).toBe('function');
  });
});

// ── Exactly one row per call ──────────────────────────────────────────────────────────────
describe('jeder Aufruf schreibt genau eine Verbrauchszeile', () => {
  it('mit Träger, App, Art, Modell und Verbindung — ohne Wortlaut', async () => {
    await runWithCostBearer({ bearer: 'nutzerin', appId: 4 }, () =>
      createChatMessage(frage('geheimer Prompt', 'geheime Frage'), 'chat', {
        appId: 9,
        kind: 'fill',
      })
    );
    const [z, ...rest] = zeilen();
    expect(rest).toEqual([]);
    expect(z).toMatchObject({
      bearer: 'nutzerin',
      // The call's app (scope) takes precedence over the entry point's.
      appId: 9,
      kind: 'fill',
      model: 'modell-x',
      connectionSlug: 'spiegel',
      inputTokens: 11,
      outputTokens: 3,
      estimated: false,
      ok: true,
    });
    const alleParameter = JSON.stringify(queryMock.mock.calls);
    expect(alleParameter).not.toContain('geheim');
  });

  it('ohne gesetzten Kostenträger zählt der Aufruf als „unbekannt" statt zu verschwinden', async () => {
    await createChatMessage(frage('s', 'x'), undefined, CHAT);
    expect(zeilen()).toHaveLength(1);
    expect(zeilen()[0]!.bearer).toBe('unbekannt');
  });

  it('ein abgelehnter Aufruf hinterlässt eine Zeile mit Fehler-Code und wirft weiter', async () => {
    chatAntwort = async () => {
      throw new AppError(502, 'INTERNAL_ERROR', 'Anbieter antwortete 500');
    };
    await expect(createChatMessage(frage('s', 'x'), undefined, CHAT)).rejects.toMatchObject({
      statusCode: 502,
    });
    expect(zeilen()).toEqual([
      expect.objectContaining({
        ok: false,
        errorCode: 'INTERNAL_ERROR',
        inputTokens: 0,
        outputTokens: 0,
        estimated: false,
      }),
    ]);
  });

  it('ein roher Treiberfehler kommt bereinigt heraus und wird so gebucht (ADR 0248)', async () => {
    // This is how the Anthropic SDK throws: status on the object, provider body in the message.
    chatAntwort = async () => {
      throw Object.assign(
        new Error(
          '403 {"error":{"message":"Key limit exceeded. Manage it using https://openrouter.ai/keys/3a40f7cd97478c899b5643f7c2916b83"}}'
        ),
        { status: 403 }
      );
    };
    const fehler = await createChatMessage(frage('s', 'x'), undefined, CHAT).catch((e) => e);
    expect(fehler).toMatchObject({ statusCode: 502, code: 'AI_PROVIDER_ERROR' });
    expect(fehler.message).toContain('Key limit exceeded');
    expect(fehler.message).not.toMatch(/openrouter\.ai|3a40f7cd/);
    expect(zeilen()).toEqual([
      expect.objectContaining({ ok: false, errorCode: 'AI_PROVIDER_ERROR' }),
    ]);
  });

  it('scheitert das Schreiben, bleibt die Antwort — und der Fehler wird gezählt', async () => {
    usageSchreibenScheitert = true;
    const r = await createChatMessage(frage('s', 'x'), undefined, CHAT);
    expect(r.text).toBe('ok');
    expect(aiUsageWriteFailures()).toBe(1);
  });

  it('ohne verfügbare Verbindung entsteht keine Zeile — es gab keinen Modellaufruf', async () => {
    verbindungen = [];
    await expect(createChatMessage(frage('s', 'x'), undefined, CHAT)).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
    });
    expect(zeilen()).toEqual([]);
  });

  it('der Verbindungstest der Verwaltung zählt als `probe`', async () => {
    await runWithCostBearer({ bearer: 'verwalterin' }, () =>
      probeLlmConnection({
        id: 1,
        appId: null,
        name: 'spiegel',
        slug: 'spiegel',
        provider: 'spiegel',
        config: {},
        secretRef: null,
        isActive: true,
      })
    );
    expect(zeilen()).toEqual([
      expect.objectContaining({ kind: 'probe', bearer: 'verwalterin', connectionSlug: 'spiegel' }),
    ]);
  });
});

// ── (c) Build agent: n turns ⇒ n rows, one run ───────────────────────────────────────────────
describe('keine Doppelzählung im Bau-Agenten', () => {
  it('jeder Turn ist eine Zeile mit der Kennung des Laufs; `ai_run` wird hier nicht beschrieben', async () => {
    const turn = (n: number): LlmAgentTurn => ({
      text: '',
      toolCalls: [{ id: `t${n}`, name: 'gibt_es_nicht', input: {} }],
      raw: {},
      usage: { inputTokens: 1000 * n, outputTokens: 10 },
    });
    agentTurns = [turn(1), turn(2)];
    await runWithCostBearer({ bearer: 'verwalterin' }, () =>
      runInAiRun(77, () =>
        runAgent([{ role: 'user', content: 'bau' }], { appId: null, username: 'verwalterin' })
      )
    );
    const z = zeilen();
    // Two tool turns plus the final turn: three model calls, three rows.
    expect(z).toHaveLength(3);
    expect(z.every((r) => r.kind === 'builder' && r.runId === 77)).toBe(true);
    expect(z.map((r) => r.inputTokens)).toEqual([1000, 2000, 5]);
    // The wrapper is written by the route (startAiRun/finishAiRun) — the counting point creates none.
    const laufZeilen = queryMock.mock.calls.filter(
      ([sql]) => typeof sql === 'string' && /INSERT INTO app\.ai_run\b/.test(sql)
    );
    expect(laufZeilen).toEqual([]);
  });

  it('ohne Kennung (Protokoll nicht schreibbar) läuft der Agent weiter, die Zeilen ohne Lauf', async () => {
    await runWithCostBearer({ bearer: 'verwalterin' }, () =>
      runInAiRun(null, () =>
        createMessage({ system: 's', tools: [], messages: [] }, 'agent', { kind: 'builder' })
      )
    );
    expect(zeilen()).toEqual([expect.objectContaining({ runId: null, bearer: 'verwalterin' })]);
  });
});

// ── (d) Stream with and without reported usage ───────────────────────────────────────────────
describe('Strom: gemeldet, geschätzt, abgebrochen', () => {
  it('meldet der Anbieter den Verbrauch, wird er übernommen', async () => {
    await createChatStream(frage('s', 'x'), () => {}, undefined, CHAT);
    expect(zeilen()[0]).toMatchObject({ inputTokens: 11, outputTokens: 3, estimated: false });
  });

  it('ohne Angabe wird aus Zeichen / 4 geschätzt und die Zeile gekennzeichnet', async () => {
    streamAblauf = async (d) => {
      d('Hallo ');
      d('Welt');
      return { text: 'Hallo Welt' };
    };
    // Eingabe: 4 + 4 Zeichen ⇒ 2 Tokens; Ausgabe: 10 Zeichen ⇒ 3 Tokens.
    const r = await createChatStream(frage('abcd', 'efgh'), () => {}, undefined, CHAT);
    expect(zeilen()[0]).toMatchObject({ inputTokens: 2, outputTokens: 3, estimated: true });
    // The response to the caller stays as the provider gave it — the estimate belongs to the record.
    expect(r.usage).toBeUndefined();
  });

  it('bricht der Strom ab, zählt geschätzt, was schon floss — und der Fehler bleibt', async () => {
    const deltas: string[] = [];
    streamAblauf = async (d) => {
      d('12345678');
      throw new AppError(504, 'AI_TIMEOUT', 'stalled');
    };
    await expect(
      createChatStream(frage('abcd', 'efgh'), (t) => deltas.push(t), undefined, CHAT)
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT' });
    expect(deltas).toEqual(['12345678']);
    expect(zeilen()).toEqual([
      expect.objectContaining({
        ok: false,
        errorCode: 'AI_TIMEOUT',
        inputTokens: 2,
        outputTokens: 2,
        estimated: true,
      }),
    ]);
  });
});

// ── (e) OpenRouter reports the costs, the driver asks for usage on a stream ───────────────────
function sse(frames: unknown[]): Response {
  const body = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('Kosten aus der Antwort (OpenRouter)', () => {
  beforeEach(() => {
    verbindungen = [verbindung('openai-compatible', { baseUrl: 'https://router.test/v1' })];
  });

  it('übernimmt `usage.cost` als US-Dollar in den Nachweis', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Antwort' } }],
          usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.00042 },
        }),
        { status: 200 }
      )
    );
    const r = await createChatMessage(frage('s', 'x'), undefined, CHAT);
    expect(r.usage).toMatchObject({ cost: 0.00042, currency: 'USD' });
    expect(zeilen()[0]).toMatchObject({
      connectionSlug: 'router',
      inputTokens: 100,
      outputTokens: 20,
      cost: 0.00042,
      currency: 'USD',
    });
  });

  it('mit eigenem Anbieter-Schlüssel zählt die Rechnung des Anbieters dazu', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Antwort' } }],
          usage: {
            prompt_tokens: 1,
            completion_tokens: 1,
            cost: 0.0001,
            is_byok: true,
            cost_details: { upstream_inference_cost: 0.002 },
          },
        }),
        { status: 200 }
      )
    );
    await createChatMessage(frage('s', 'x'), undefined, CHAT);
    expect(zeilen()[0]!.cost).toBeCloseTo(0.0021, 10);
  });

  it('ohne Kostenangabe (Core, lokal) bleiben Betrag und Währung leer', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Antwort' } }],
          usage: { prompt_tokens: 7, completion_tokens: 2 },
        }),
        { status: 200 }
      )
    );
    await createChatMessage(frage('s', 'x'), undefined, CHAT);
    expect(zeilen()[0]).toMatchObject({ cost: null, currency: null, inputTokens: 7 });
  });

  it('der Strom fragt nach dem Verbrauch und nimmt Kosten aus dem Schluss-Frame', async () => {
    fetchMock.mockResolvedValueOnce(
      sse([
        { choices: [{ delta: { content: 'Hal' } }], usage: null },
        { choices: [{ delta: { content: 'lo' } }], usage: null },
        { choices: [], usage: { prompt_tokens: 30, completion_tokens: 2, cost: 0.0009 } },
      ])
    );
    const r = await createChatStream(frage('s', 'x'), () => {}, undefined, CHAT);
    expect(r.text).toBe('Hallo');
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(zeilen()[0]).toMatchObject({
      inputTokens: 30,
      outputTokens: 2,
      cost: 0.0009,
      currency: 'USD',
      estimated: false,
    });
  });
});

// ── Migration 153 ──────────────────────────────────────────────────────────────────────────────
describe('Migration 153: die Tabelle trägt, was die Zählung und die Summen brauchen', () => {
  const sql = readFileSync(
    resolve(import.meta.dirname, '../../../../db/migrations/153_ki_verbrauch.sql'),
    'utf8'
  );

  it('indiziert den Zeitstempel — die Tagessumme darf kein Seq Scan sein (Spike V2)', () => {
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS \w+ ON app\.ai_usage\(created_at\)/);
    expect(sql).toMatch(/ON app\.ai_usage\(bearer, created_at\)/);
  });

  it('ein Nachweis überlebt seine App und seinen Lauf (SET NULL, wie ai_run seit Mig. 137)', () => {
    expect(sql).toMatch(/app_id\s+INTEGER REFERENCES app\.application\(id\) ON DELETE SET NULL/);
    expect(sql).toMatch(/run_id\s+INTEGER REFERENCES app\.ai_run\(id\) ON DELETE SET NULL/);
  });

  it('übernimmt den Bestand nur in eine leere Tabelle — ein zweiter Lauf doppelt nichts', () => {
    expect(sql).toMatch(/IF NOT EXISTS \(SELECT 1 FROM app\.ai_usage\) THEN/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS app\.ai_usage/);
  });
});
