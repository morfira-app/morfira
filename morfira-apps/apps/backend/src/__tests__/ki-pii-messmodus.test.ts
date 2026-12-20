import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0186: the **measure mode** of PII protection at the choke point `llm-client.ts` and
 * the **classification** of the connections.
 *
 *  - Classification: loopback, `core-backend`, private networks ⇒ `local`; `openrouter.ai` ⇒
 *    `external`; a setting by the admin wins; the env connection follows its address (E5).
 *  - Measure mode: a call to an external connection is counted (`ai_usage`), the content that the
 *    provider receives stays **unchanged**, and no value is in the database or log.
 *  - Local is not measured; image/PDF blocks count as a file; a detection error does not tip over
 *    the call, but is counted.
 *
 * Neutral test values: example domain, sample IBAN, number from the test range.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createChatMessage, createChatStream, createMessage } =
  await import('../services/ai/llm-client.js');
const { connectionDataLocation, envConnection } = await import('../services/ai/llm-connections.js');
const { piiMeasureFailures, resetPiiMeasureFailures, PII_MESS_GRENZE } =
  await import('../services/ai/pii-messung.js');
const { logger } = await import('../logger.js');
const { AppError } = await import('../middleware/error-handler.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
type LlmChatParams = import('../services/ai/providers/types.js').LlmChatParams;
type LlmAgentParams = import('../services/ai/providers/types.js').LlmAgentParams;
type LlmConnection = import('../services/ai/llm-connections.js').LlmConnection;

const EMAIL = 'kundin@example.com';
const IBAN = 'DE89 3704 0044 0532 0130 00';
const TELEFON = '+49 30 1234567';

// ── A provider that records what it receives ─────────────────────────────────────────────
let empfangen: Array<LlmChatParams | LlmAgentParams> = [];
let chatScheitert = false;

registerLlmProvider(
  'mitschrift',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async (p) => {
      empfangen.push(p);
      return { text: 'fertig', toolCalls: [], raw: {}, usage: { inputTokens: 5, outputTokens: 1 } };
    },
    createChatMessage: async (p) => {
      empfangen.push(p);
      if (chatScheitert) throw new AppError(502, 'INTERNAL_ERROR', 'Anbieter antwortete 500');
      return { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
    },
    createChatStream: async (p, onDelta) => {
      empfangen.push(p);
      onDelta('ok');
      return { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
    },
  }),
  // Like openai-compatible: the driver reads the address — the classification follows it.
  { needsBaseUrl: true, canListModels: false }
);

function zeile(slug: string, config: Record<string, unknown>, provider = 'mitschrift') {
  return {
    id: 1,
    app_id: null,
    name: slug,
    slug,
    provider,
    config: { defaultModel: 'modell-x', ...config },
    secret_ref: null,
    is_active: true,
  };
}

// Since ADR 0255, `pseudonymize` is the default for external; this file tests the measure mode and
// therefore sets it explicitly. The protection itself is tested by `ki-pii-schutz.test.ts`.
const MESSEN = { piiAction: 'measure' };
const VERBINDUNGEN = [
  // Files explicitly allowed: here things are counted, not blocked (the block: ADR 0256,
  // `ki-pii-schutz.test.ts`).
  zeile('extern', { baseUrl: 'https://openrouter.ai/api/v1', ...MESSEN, fileAction: 'allow' }),
  zeile('lokal', { baseUrl: 'http://core-backend:8000/v1' }),
  zeile('extern-als-lokal', {
    baseUrl: 'https://openrouter.ai/api/v1',
    dataLocation: 'local',
    ...MESSEN,
  }),
  zeile('lokal-als-extern', {
    baseUrl: 'http://192.168.0.10/v1',
    dataLocation: 'external',
    ...MESSEN,
  }),
];

interface PiiZeile {
  connectionSlug: string;
  ok: boolean;
  dataLocation: string | null;
  piiMode: string | null;
  piiCounts: Record<string, number> | null;
  piiFiles: number | null;
  piiIncomplete: boolean;
}

function zeilen(): PiiZeile[] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => {
      const v = p as unknown[];
      return {
        connectionSlug: v[7] as string,
        ok: v[14] as boolean,
        dataLocation: v[18] as string | null,
        piiMode: v[19] as string | null,
        piiCounts: v[20] === null ? null : (JSON.parse(v[20] as string) as Record<string, number>),
        piiFiles: v[21] as number | null,
        piiIncomplete: v[22] as boolean,
      };
    });
}

const warnSpy = vi.spyOn(logger, 'warn');

beforeEach(() => {
  empfangen = [];
  chatScheitert = false;
  resetPiiMeasureFailures();
  warnSpy.mockClear();
  queryMock.mockReset().mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('llm_connection')) {
      const slug = params?.[0];
      const rows = typeof slug === 'string' ? VERBINDUNGEN.filter((c) => c.slug === slug) : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const CHAT = { kind: 'chat' } as const;
const frage = (system: string, content: LlmChatParams['messages'][number]['content']) => ({
  system,
  messages: [{ role: 'user' as const, content }],
});

// ── Classification ────────────────────────────────────────────────────────────────────────────────
function verbindung(
  config: Record<string, unknown>,
  provider = 'openai-compatible'
): LlmConnection {
  return {
    id: 1,
    appId: null,
    name: 'v',
    slug: 'v',
    provider,
    config,
    secretRef: null,
    isActive: true,
  };
}

describe('Einstufung je Verbindung (ADR 0186)', () => {
  it.each([
    'http://localhost:11434/v1',
    'http://core-backend:8000/v1',
    'http://192.168.0.10:8000/v1',
    'http://10.1.2.3/v1',
  ])('%s ist lokal (Vorgabe aus der Adresse)', (baseUrl) => {
    expect(connectionDataLocation(verbindung({ baseUrl }))).toEqual({
      location: 'local',
      source: 'address',
    });
  });

  it('openrouter.ai ist extern', () => {
    expect(
      connectionDataLocation(verbindung({ baseUrl: 'https://openrouter.ai/api/v1' })).location
    ).toBe('external');
  });

  it('die Festlegung des Admins gewinnt in beide Richtungen', () => {
    expect(
      connectionDataLocation(
        verbindung({ baseUrl: 'https://openrouter.ai/api/v1', dataLocation: 'local' })
      )
    ).toEqual({ location: 'local', source: 'admin' });
    expect(
      connectionDataLocation(
        verbindung({ baseUrl: 'http://localhost/v1', dataLocation: 'external' })
      )
    ).toEqual({ location: 'external', source: 'admin' });
  });

  it('ein Treiber mit festem Anbieter-Endpunkt bleibt extern, auch mit lokaler Adresse', () => {
    expect(
      connectionDataLocation(verbindung({ baseUrl: 'http://localhost/v1' }, 'anthropic')).location
    ).toBe('external');
  });

  describe('die Env-Verbindung folgt ihrer Adresse (E5: der Core-Weg ist lokal)', () => {
    const gemerkt = { ...process.env };
    afterEach(() => {
      for (const k of ['AI_PROVIDER', 'AI_OPENAI_BASE_URL']) {
        if (gemerkt[k] === undefined) delete process.env[k];
        else process.env[k] = gemerkt[k];
      }
    });

    it('ab Werk (core-backend) lokal, auf eine Cloud-Adresse umgestellt extern', () => {
      process.env['AI_PROVIDER'] = 'openai-compatible';
      process.env['AI_OPENAI_BASE_URL'] = 'http://core-backend:8000/v1';
      expect(connectionDataLocation(envConnection()!).location).toBe('local');
      process.env['AI_OPENAI_BASE_URL'] = 'https://api.openai.com/v1';
      expect(connectionDataLocation(envConnection()!).location).toBe('external');
    });
  });
});

// ── Measure mode ─────────────────────────────────────────────────────────────────────────────────
describe('Messmodus an der Engstelle (ADR 0186)', () => {
  it('extern: E-Mail, IBAN und Telefon werden gezählt, der Anbieter bekommt den Inhalt unverändert', async () => {
    const params = frage(`Kontext: ${EMAIL}`, `Bitte auf ${IBAN} überweisen, Rückruf ${TELEFON}.`);
    const vorher = structuredClone(params);
    const r = await createChatMessage({ ...params, model: '@extern/m' }, undefined, CHAT);
    expect(r.text).toBe('ok');

    // Unchanged: the same messages (the same object), the same wording.
    const bekommen = empfangen[0] as LlmChatParams;
    expect(bekommen.system).toBe(vorher.system);
    expect(bekommen.messages).toBe(params.messages);
    expect(bekommen.messages).toEqual(vorher.messages);

    expect(zeilen()).toEqual([
      {
        connectionSlug: 'extern',
        ok: true,
        dataLocation: 'external',
        piiMode: 'measure',
        piiCounts: { email: 1, iban: 1, phone: 1 },
        piiFiles: 0,
        piiIncomplete: false,
      },
    ]);
  });

  it('kein Wert steht in der Datenbank oder im Log', async () => {
    await createChatMessage(
      { ...frage(EMAIL, `${IBAN} ${TELEFON}`), model: '@extern/m' },
      undefined,
      CHAT
    );
    const alles = JSON.stringify([queryMock.mock.calls, warnSpy.mock.calls]);
    for (const wert of [EMAIL, IBAN, '1234567', 'DE89']) expect(alles).not.toContain(wert);
  });

  it('lokal wird nicht gemessen — nur eingestuft', async () => {
    await createChatMessage({ ...frage(EMAIL, IBAN), model: '@lokal/m' }, undefined, CHAT);
    expect(zeilen()).toEqual([
      expect.objectContaining({
        dataLocation: 'local',
        piiMode: null,
        piiCounts: null,
        piiFiles: null,
        piiIncomplete: false,
      }),
    ]);
  });

  it('die Festlegung des Admins entscheidet auch über die Messung', async () => {
    await createChatMessage(
      { ...frage(EMAIL, 'x'), model: '@extern-als-lokal/m' },
      undefined,
      CHAT
    );
    await createChatMessage(
      { ...frage(EMAIL, 'x'), model: '@lokal-als-extern/m' },
      undefined,
      CHAT
    );
    expect(zeilen().map((z) => [z.connectionSlug, z.dataLocation, z.piiCounts])).toEqual([
      ['extern-als-lokal', 'local', null],
      ['lokal-als-extern', 'external', { email: 1 }],
    ]);
  });

  it('Bild- und PDF-Blöcke zählen als Datei an eine freigegebene externe Verbindung — und gehen unverändert hinaus', async () => {
    const bloecke = [
      { type: 'text' as const, text: `Rechnung von ${EMAIL}` },
      { type: 'image' as const, mediaType: 'image/png', base64: 'aGFsbG8=' },
      { type: 'document' as const, mediaType: 'application/pdf', base64: 'JVBERi0=' },
    ];
    await createChatMessage({ ...frage('lies', bloecke), model: '@extern/m' }, 'vision', {
      kind: 'extract',
    });
    expect((empfangen[0] as LlmChatParams).messages[0]!.content).toBe(bloecke);
    expect(zeilen()[0]).toMatchObject({ piiFiles: 2, piiCounts: { email: 1 } });
  });

  it('Agent: Werkzeug-Ergebnisse werden in der Tiefe durchsucht, auch der Verlauf (raw); Werkzeug-Definitionen nicht', async () => {
    const params: LlmAgentParams = {
      system: 'Du baust Apps.',
      model: '@extern/m',
      // Platform code, not content — its example does not count.
      tools: [
        {
          name: 'send_mail',
          description: 'Schickt eine Mail, z. B. an name@example.com',
          input_schema: { type: 'object' },
        },
      ],
      messages: [
        { role: 'user', text: 'Zeig mir die Kunden.' },
        // In the text form a `\n` precedes the number — without parsing it would go undetected.
        {
          role: 'user',
          toolResults: [
            {
              toolUseId: 't1',
              content: JSON.stringify({ rows: [{ mail: EMAIL, notiz: 'Rückruf:\n0301234567' }] }),
            },
          ],
        },
        {
          role: 'assistant',
          raw: { content: [{ type: 'text', text: `Ich schreibe an ${EMAIL}` }] },
        },
      ],
    };
    const vorher = structuredClone(params);
    await createMessage(params, 'agent', { kind: 'builder' });
    expect((empfangen[0] as LlmAgentParams).messages).toEqual(vorher.messages);
    expect(zeilen()[0]!.piiCounts).toEqual({ email: 2, phone: 1 });
  });

  it('auch der Strom und ein gescheiterter Aufruf werden gemessen', async () => {
    await createChatStream({ ...frage(EMAIL, 'x'), model: '@extern/m' }, () => {}, undefined, CHAT);
    chatScheitert = true;
    await expect(
      createChatMessage({ ...frage(EMAIL, 'x'), model: '@extern/m' }, undefined, CHAT)
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(zeilen().map((z) => [z.ok, z.piiCounts])).toEqual([
      [true, { email: 1 }],
      [false, { email: 1 }],
    ]);
  });

  it('ein Fehler der Erkennung kippt den Aufruf nicht — er wird gezählt, ohne Inhalt im Log', async () => {
    const kaputt = {};
    Object.defineProperty(kaputt, 'content', {
      enumerable: true,
      get() {
        throw new Error(`kaputt bei ${EMAIL}`);
      },
    });
    const turn = await createMessage(
      {
        system: 's',
        tools: [],
        model: '@extern/m',
        messages: [{ role: 'assistant', raw: kaputt }],
      },
      'agent',
      { kind: 'builder' }
    );
    expect(turn.text).toBe('fertig');
    expect(zeilen()[0]).toMatchObject({ ok: true, piiCounts: null, piiIncomplete: true });
    expect(piiMeasureFailures()).toBe(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(EMAIL);
  });

  it('über der Obergrenze wird nicht weiter durchsucht, und die Messung heißt unvollständig', async () => {
    const lang = `${'x'.repeat(PII_MESS_GRENZE)} ${EMAIL}`;
    await createChatMessage({ ...frage('s', lang), model: '@extern/m' }, undefined, CHAT);
    expect(zeilen()[0]).toMatchObject({ piiCounts: {}, piiIncomplete: true });
  });
});

// ── The administration shows the classification ───────────────────────────────────────────────────────
describe('GET /api/admin/global/llm-connections nennt die wirksame Einstufung', () => {
  it('Vorgabe aus der Adresse und Festlegung, unterscheidbar', async () => {
    queryMock.mockImplementation((sql: string) => {
      const rows = sql.includes('llm_connection') ? VERBINDUNGEN : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    });
    const token = signToken({
      userId: 1,
      username: 'verwalterin',
      displayName: 'x',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: true,
      isSuperAdmin: false,
    });
    const res = await request(createApp())
      .get('/api/admin/global/llm-connections')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const liste = (
      res.body.data.connections as Array<{
        slug: string;
        data_location: string;
        data_location_source: string;
      }>
    )
      .filter((c) => c.slug !== 'env')
      .map((c) => [c.slug, c.data_location, c.data_location_source]);
    expect(liste).toEqual([
      ['extern', 'external', 'address'],
      ['lokal', 'local', 'address'],
      ['extern-als-lokal', 'local', 'admin'],
      ['lokal-als-extern', 'external', 'admin'],
    ]);
  });
});
