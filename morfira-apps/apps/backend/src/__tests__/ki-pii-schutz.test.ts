import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0255: the **PII protection** at the choke point `llm-client.ts`.
 *
 *  - The default for external is `pseudonymize`: the provider sees no value, only placeholders; text,
 *    stream and **tool arguments** come back with the real values.
 *  - The mapping applies per AI run (the same value, the same placeholder across the steps of an
 *    agent) and only in memory — no value in the database or log.
 *  - Failure is loud: an unknown placeholder makes the response unusable, a tool call containing it
 *    is not executed; an oversized content does not go out unchecked.
 *  - `redact` blacks out, `block` lets nothing out (and books the rejection), `measure` only counts,
 *    local stays untouched.
 *  - Signed thinking blocks in the history stay unchanged (otherwise the provider would reject the
 *    step).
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
const { runInAiRun } = await import('../services/ai/cost-bearer.js');
const { PII_MESS_GRENZE } = await import('../services/ai/pii-messung.js');
const { PLATZHALTER_IM_ERGEBNIS } = await import('../services/ai/pii-schutz.js');
const { logger } = await import('../logger.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { FILE_ACTIONS, PII_ACTIONS, effectiveFileAction, effectivePiiAction } =
  await import('@morfira/builder-shared');
const { llmConnectionConfigSchema } = await import('@morfira/zod-schemas');
type LlmChatParams = import('../services/ai/providers/types.js').LlmChatParams;
type LlmAgentParams = import('../services/ai/providers/types.js').LlmAgentParams;
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;

const EMAIL = 'kundin@example.com';
const IBAN = 'DE89 3704 0044 0532 0130 00';
const TELEFON = '+49 30 1234567';

// ── A provider that records and answers what the test specifies ───────────────────────────
let empfangen: Array<LlmChatParams | LlmAgentParams> = [];
/** Chat response — default: the content of the last message, like a model that quotes it. */
let antwort: (p: LlmChatParams) => string;
let naechsterTurn: (p: LlmAgentParams) => LlmAgentTurn;

const letzte = (p: LlmChatParams): string => {
  const c = p.messages[p.messages.length - 1]!.content;
  return typeof c === 'string' ? c : '';
};

registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async (p) => {
      empfangen.push(structuredClone(p));
      return naechsterTurn(p);
    },
    createChatMessage: async (p) => {
      empfangen.push(structuredClone(p));
      return { text: antwort(p), usage: { inputTokens: 11, outputTokens: 3 } };
    },
    createChatStream: async (p, onDelta) => {
      empfangen.push(structuredClone(p));
      const text = antwort(p);
      // Character by character — like `gpt-4o-mini` in spike V3: each placeholder spread over many pieces.
      for (const ch of text) onDelta(ch);
      return { text, usage: { inputTokens: 11, outputTokens: 3 } };
    },
  }),
  { needsBaseUrl: true, canListModels: false }
);

function zeile(slug: string, config: Record<string, unknown>) {
  return {
    id: 1,
    app_id: null,
    name: slug,
    slug,
    provider: 'spiegel',
    config: { defaultModel: 'modell-x', ...config },
    secret_ref: null,
    is_active: true,
  };
}

const CLOUD = 'https://openrouter.ai/api/v1';
const VERBINDUNGEN = [
  zeile('extern', { baseUrl: CLOUD }),
  zeile('schwaerzen', { baseUrl: CLOUD, piiAction: 'redact' }),
  zeile('sperren', { baseUrl: CLOUD, piiAction: 'block' }),
  zeile('messen', { baseUrl: CLOUD, piiAction: 'measure' }),
  zeile('aus', { baseUrl: CLOUD, piiAction: 'off' }),
  zeile('lokal', { baseUrl: 'http://core-backend:8000/v1', piiAction: 'pseudonymize' }),
  zeile('dateien', { baseUrl: CLOUD, fileAction: 'allow' }),
];

interface PiiZeile {
  connectionSlug: string;
  ok: boolean;
  errorCode: string | null;
  piiMode: string | null;
  piiCounts: Record<string, number> | null;
}

function zeilen(): PiiZeile[] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => {
      const v = p as unknown[];
      return {
        connectionSlug: v[7] as string,
        ok: v[14] as boolean,
        errorCode: v[15] as string | null,
        piiMode: v[19] as string | null,
        piiCounts: v[20] === null ? null : (JSON.parse(v[20] as string) as Record<string, number>),
      };
    });
}

const warnSpy = vi.spyOn(logger, 'warn');

beforeEach(() => {
  empfangen = [];
  antwort = letzte;
  naechsterTurn = () => ({ text: 'fertig', toolCalls: [], raw: {} });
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
const frage = (verbindung: string, content: string, system = 'Du hilfst.') => ({
  system,
  model: `@${verbindung}/m`,
  messages: [{ role: 'user' as const, content }],
});
const INHALT = `Schreib an ${EMAIL}, IBAN ${IBAN}, Telefon ${TELEFON}.`;

// ── Default: pseudonymize ───────────────────────────────────────────────────────────────────
describe('Pseudonymisierung an der Engstelle (ADR 0255)', () => {
  it('extern ohne Festlegung: Der Anbieter sieht nur Platzhalter, der Aufrufer die echten Werte', async () => {
    const r = await createChatMessage(frage('extern', INHALT), undefined, CHAT);
    const gesendet = JSON.stringify(empfangen);
    for (const wert of [EMAIL, IBAN, TELEFON]) expect(gesendet).not.toContain(wert);
    const p = empfangen[0] as LlmChatParams;
    expect(p.messages[0]!.content).toBe('Schreib an ⟦EMAIL_1⟧, IBAN ⟦IBAN_1⟧, Telefon ⟦PHONE_1⟧.');
    // The model learns what the placeholders are — only if there are any.
    expect(p.system).toContain('⟦TYPE_n⟧');
    expect(r.text).toBe(INHALT);
    expect(zeilen()).toEqual([
      expect.objectContaining({
        connectionSlug: 'extern',
        ok: true,
        piiMode: 'pseudonymize',
        piiCounts: { email: 1, iban: 1, phone: 1 },
      }),
    ]);
  });

  it('ohne Treffer bleibt der Inhalt, wie er war — auch ohne Hinweis in der Systemanweisung', async () => {
    await createChatMessage(frage('extern', 'Wie spät ist es?'), undefined, CHAT);
    expect((empfangen[0] as LlmChatParams).system).toBe('Du hilfst.');
    expect(zeilen()[0]).toMatchObject({ piiMode: 'pseudonymize', piiCounts: {} });
  });

  it('kein Wert in Datenbank oder Log', async () => {
    await createChatMessage(frage('extern', INHALT), undefined, CHAT);
    const gespeichert = JSON.stringify(queryMock.mock.calls) + JSON.stringify(warnSpy.mock.calls);
    for (const wert of [EMAIL, IBAN, TELEFON]) expect(gespeichert).not.toContain(wert);
  });

  it('derselbe Wert behält im Lauf seinen Platzhalter; ein neuer Lauf beginnt neu', async () => {
    const zweiter = `Noch einmal: ${IBAN} und ${EMAIL}`;
    await runInAiRun(1, async () => {
      await createChatMessage(frage('extern', `Zuerst ${EMAIL}`), undefined, CHAT);
      await createChatMessage(frage('extern', zweiter), undefined, CHAT);
    });
    await runInAiRun(2, () => createChatMessage(frage('extern', `${IBAN}`), undefined, CHAT));
    const inhalte = empfangen.map((p) => (p as LlmChatParams).messages[0]!.content);
    expect(inhalte).toEqual([
      'Zuerst ⟦EMAIL_1⟧',
      'Noch einmal: ⟦IBAN_1⟧ und ⟦EMAIL_1⟧',
      '⟦IBAN_1⟧',
    ]);
  });

  it('ein Klammerausdruck, der schon im Inhalt stand, ist kein unbekannter Platzhalter', async () => {
    const r = await createChatMessage(
      frage('extern', `Notiz ⟦vertraulich⟧ an ${EMAIL}`),
      undefined,
      CHAT
    );
    expect(r.text).toBe(`Notiz ⟦vertraulich⟧ an ${EMAIL}`);
  });

  it('ein fremder Ausdruck in Platzhalter-Form wird nicht neu vergeben', async () => {
    const r = await createChatMessage(
      frage('extern', `Alt ⟦EMAIL_1⟧, neu ${EMAIL}`),
      undefined,
      CHAT
    );
    expect((empfangen[0] as LlmChatParams).messages[0]!.content).toBe(
      'Alt ⟦EMAIL_1⟧, neu ⟦EMAIL_2⟧'
    );
    expect(r.text).toBe(`Alt ⟦EMAIL_1⟧, neu ${EMAIL}`);
  });

  it('Fehlschlag ist laut: ein erfundener Platzhalter verwirft die Antwort', async () => {
    antwort = () => 'Die Adresse lautet ⟦EMAIL_7⟧.';
    await expect(createChatMessage(frage('extern', INHALT), undefined, CHAT)).rejects.toMatchObject(
      {
        statusCode: 502,
        code: 'AI_PII_UNRESOLVED',
      }
    );
  });

  it('der Strom bekommt jeden Platzhalter ganz zurückübersetzt, auch zeichenweise geliefert', async () => {
    const stuecke: string[] = [];
    const r = await createChatStream(
      frage('extern', INHALT),
      (t) => stuecke.push(t),
      undefined,
      CHAT
    );
    expect(stuecke.join('')).toBe(INHALT);
    expect(stuecke.some((s) => s.includes('⟦') || s.includes('⟧'))).toBe(false);
    expect(r.text).toBe(INHALT);
  });

  it('ein offenes ⟦ ohne Abschluss hält den Strom nicht auf', async () => {
    const text = `Pfeil ⟦ ${'x'.repeat(40)} Ende`;
    antwort = () => text;
    const stuecke: string[] = [];
    await createChatStream(frage('extern', 'Hallo'), (t) => stuecke.push(t), undefined, CHAT);
    expect(stuecke.join('')).toBe(text);
  });

  it('über der Obergrenze geht ein schützender Aufruf nicht hinaus', async () => {
    const lang = `${'x'.repeat(PII_MESS_GRENZE)} ${EMAIL}`;
    await expect(createChatMessage(frage('extern', lang), undefined, CHAT)).rejects.toMatchObject({
      code: 'AI_PII_FAILED',
    });
    expect(empfangen).toHaveLength(0);
  });
});

// ── Agent: history, tools, signed blocks ──────────────────────────────────────────────────
describe('Agent: Werkzeug-Ergebnisse hinaus geschützt, Werkzeug-Argumente zurück mit Wert (L4)', () => {
  const ergebnis = JSON.stringify({ rows: [{ mail: EMAIL, notiz: 'Rückruf:\n0301234567' }] });
  const agent = (
    raw: unknown = { content: [{ type: 'text', text: 'Ich lese.' }] }
  ): LlmAgentParams => ({
    system: 'Du baust Apps.',
    model: '@extern/m',
    tools: [
      {
        name: 'send_mail',
        description: 'Schickt eine Mail, z. B. an name@example.com',
        input_schema: { type: 'object' },
      },
    ],
    messages: [
      { role: 'user', text: 'Schreib der Kundin.' },
      { role: 'assistant', raw },
      { role: 'user', toolResults: [{ toolUseId: 't1', content: ergebnis }] },
    ],
  });

  it('der Anbieter sieht die Werte nicht; die Argumente seines Werkzeug-Aufrufs tragen sie wieder', async () => {
    naechsterTurn = () => ({
      text: 'Ich schreibe an ⟦EMAIL_1⟧.',
      toolCalls: [{ id: 'c1', name: 'send_mail', input: { to: '⟦EMAIL_1⟧', cc: ['⟦PHONE_1⟧'] } }],
      raw: { content: [{ type: 'tool_use', input: { to: '⟦EMAIL_1⟧' } }] },
    });
    const turn = await createMessage(agent(), 'agent', { kind: 'builder' });
    const gesendet = empfangen[0] as LlmAgentParams;
    expect(JSON.stringify(gesendet.messages)).not.toContain(EMAIL);
    expect(JSON.stringify(gesendet.messages)).not.toContain('0301234567');
    // Tool definitions are code, not content — unchanged.
    expect(gesendet.tools).toEqual(agent().tools);
    expect(turn.text).toBe(`Ich schreibe an ${EMAIL}.`);
    expect(turn.toolCalls[0]!.input).toEqual({ to: EMAIL, cc: ['0301234567'] });
    // `raw` goes back to the model as history — just as it wrote it.
    expect(turn.raw).toEqual({ content: [{ type: 'tool_use', input: { to: '⟦EMAIL_1⟧' } }] });
  });

  it('ein Werkzeug-Aufruf mit unbekanntem Platzhalter wird nicht ausgeführt', async () => {
    naechsterTurn = () => ({
      text: '',
      toolCalls: [{ id: 'c1', name: 'send_mail', input: { to: '⟦EMAIL_9⟧' } }],
      raw: {},
    });
    await expect(createMessage(agent(), 'agent', { kind: 'builder' })).rejects.toMatchObject({
      code: 'AI_PII_UNRESOLVED',
    });
  });

  it('über die Schritte eines Laufs bleibt der Platzhalter derselbe', async () => {
    await runInAiRun(7, async () => {
      await createMessage(agent(), 'agent', { kind: 'builder' });
      await createMessage(agent(), 'agent', { kind: 'builder' });
    });
    const [a, b] = empfangen as LlmAgentParams[];
    expect(JSON.stringify(a!.messages)).toBe(JSON.stringify(b!.messages));
    expect(JSON.stringify(a!.messages)).toContain('⟦EMAIL_1⟧');
  });

  it('signierte Denkblöcke bleiben unverändert — gezählt werden sie trotzdem', async () => {
    const denken = {
      content: [
        { type: 'thinking', thinking: `Sie heißt ${EMAIL}`, signature: 'c2lnbmF0dXI=' },
        // Here only the block's type protects — `data` is not a special key.
        { type: 'redacted_thinking', data: `verschluesselt ${EMAIL}` },
        { type: 'text', text: `Antwort an ${EMAIL}` },
      ],
      // OpenRouter: encrypted reasoning — here the key protects.
      reasoning_details: [{ format: 'x', text: `für ${EMAIL}` }],
    };
    await createMessage(agent(denken), 'agent', { kind: 'builder' });
    const raw = ((empfangen[0] as LlmAgentParams).messages[1] as { raw: typeof denken }).raw;
    expect(raw.content[0]).toEqual(denken.content[0]);
    expect(raw.content[1]).toEqual(denken.content[1]);
    expect(raw.content[2]).toEqual({ type: 'text', text: 'Antwort an ⟦EMAIL_1⟧' });
    expect((raw as unknown as typeof denken).reasoning_details).toEqual(denken.reasoning_details);
    // Two thinking blocks, reasoning, text and tool result: the address five times, the number once.
    expect(zeilen()[0]!.piiCounts).toEqual({ email: 5, phone: 1 });
  });
});

// ── ADR 0409: what the model wrote itself, and the note on the result ──────────────────────────
describe('Eigene Werte des Modells und der Hinweis am Werkzeug-Ergebnis (Physio-Demo PH1/PH3)', () => {
  const EIGENE = '+49 511 5550142';
  const schritt = (ergebnis: string): LlmAgentParams => ({
    system: 'Du baust Apps.',
    model: '@extern/m',
    tools: [],
    messages: [
      { role: 'user', text: 'Leg Beispielpatienten an.' },
      {
        role: 'assistant',
        raw: { content: [{ type: 'tool_use', input: { telefon: EIGENE } }] },
      },
      { role: 'user', toolResults: [{ toolUseId: 't1', content: ergebnis }] },
    ],
  });

  it('eine Nummer, die das Modell selbst schrieb, sieht es im nächsten Schritt im Klartext', async () => {
    await runInAiRun(9, async () => {
      // Step 1: the model invents sample data in plain text.
      naechsterTurn = () => ({
        text: '',
        toolCalls: [{ id: 'c1', name: 'write_record', input: { telefon: EIGENE } }],
        raw: { content: [{ type: 'tool_use', input: { telefon: EIGENE } }] },
      });
      await createMessage(
        { ...schritt('{}'), messages: [{ role: 'user', text: 'Leg an.' }] },
        'agent',
        { kind: 'builder' }
      );
      naechsterTurn = () => ({ text: 'fertig', toolCalls: [], raw: {} });
      // Step 2: the result shows the number — and a foreign one.
      await createMessage(schritt(JSON.stringify({ telefon: EIGENE, kontakt: TELEFON })), 'agent', {
        kind: 'builder',
      });
    });
    const gesendet = JSON.stringify((empfangen[1] as LlmAgentParams).messages);
    expect(gesendet).toContain(EIGENE);
    // The foreign number stays hidden — so the detection ran.
    expect(gesendet).not.toContain(TELEFON);
    expect(gesendet).toContain('⟦PHONE_1⟧');
  });

  it('ein zurückübersetzter Platzhalter wird nicht „eigen“ — der echte Wert bleibt verborgen', async () => {
    const schritt = (ergebnis: string): LlmAgentParams => ({
      system: 'Du baust Apps.',
      model: '@extern/m',
      tools: [],
      messages: [
        { role: 'user', text: 'Ruf die Kundin an.' },
        { role: 'assistant', raw: { content: [{ type: 'text', text: 'Ich lese.' }] } },
        { role: 'user', toolResults: [{ toolUseId: 't1', content: ergebnis }] },
      ],
    });
    await runInAiRun(10, async () => {
      await createMessage(schritt(JSON.stringify({ kontakt: TELEFON })), 'agent', {
        kind: 'builder',
      });
      naechsterTurn = () => ({
        text: '',
        toolCalls: [{ id: 'c1', name: 'write_record', input: { telefon: '⟦PHONE_1⟧' } }],
        raw: {},
      });
      const turn = await createMessage(schritt(JSON.stringify({ kontakt: TELEFON })), 'agent', {
        kind: 'builder',
      });
      expect(turn.toolCalls[0]!.input).toEqual({ telefon: TELEFON });
      naechsterTurn = () => ({ text: 'fertig', toolCalls: [], raw: {} });
      await createMessage(schritt(JSON.stringify({ kontakt: TELEFON })), 'agent', {
        kind: 'builder',
      });
    });
    expect(JSON.stringify((empfangen[2] as LlmAgentParams).messages)).not.toContain(TELEFON);
  });

  it('ein Werkzeug-Ergebnis mit verborgenem Wert trägt den Hinweis, eines ohne nicht', async () => {
    await createMessage(schritt(JSON.stringify({ kontakt: TELEFON })), 'agent', {
      kind: 'builder',
    });
    await createMessage(schritt(JSON.stringify({ n: 3 })), 'agent', { kind: 'builder' });
    const inhalt = (p: LlmAgentParams) =>
      (p.messages[2] as { toolResults: Array<{ content: string }> }).toolResults[0]!.content;
    expect(inhalt(empfangen[0] as LlmAgentParams)).toContain(PLATZHALTER_IM_ERGEBNIS);
    expect(inhalt(empfangen[1] as LlmAgentParams)).toBe(JSON.stringify({ n: 3 }));
    // The note quotes no bracketed expression — otherwise the response could return it as unknown.
    expect(PLATZHALTER_IM_ERGEBNIS).not.toMatch(/[⟦⟧]/);
  });
});

// ── The other actions ─────────────────────────────────────────────────────────────────────────
describe('redact, block, measure, off und lokal', () => {
  it('redact schwärzt ohne Rückübersetzung', async () => {
    const r = await createChatMessage(frage('schwaerzen', `Mail ${EMAIL}`), undefined, CHAT);
    expect((empfangen[0] as LlmChatParams).messages[0]!.content).toBe('Mail [REDACTED:email]');
    expect(r.text).toBe('Mail [REDACTED:email]');
    expect(zeilen()[0]).toMatchObject({ piiMode: 'redact', piiCounts: { email: 1 } });
  });

  it('block lässt einen Aufruf mit Treffer nicht hinaus — und bucht die Abweisung', async () => {
    await expect(
      createChatMessage(frage('sperren', `Mail ${EMAIL}`), undefined, CHAT)
    ).rejects.toMatchObject({ statusCode: 422, code: 'AI_PII_BLOCKED' });
    expect(empfangen).toHaveLength(0);
    expect(zeilen()).toEqual([
      expect.objectContaining({
        ok: false,
        errorCode: 'AI_PII_BLOCKED',
        piiMode: 'block',
        piiCounts: { email: 1 },
      }),
    ]);
  });

  it('block ohne Treffer lässt den Aufruf durch', async () => {
    const r = await createChatMessage(frage('sperren', 'Hallo'), undefined, CHAT);
    expect(r.text).toBe('Hallo');
  });

  it('measure zählt und verändert nichts', async () => {
    const r = await createChatMessage(frage('messen', INHALT), undefined, CHAT);
    expect((empfangen[0] as LlmChatParams).messages[0]!.content).toBe(INHALT);
    expect(r.text).toBe(INHALT);
    expect(zeilen()[0]).toMatchObject({
      piiMode: 'measure',
      piiCounts: { email: 1, iban: 1, phone: 1 },
    });
  });

  it('off weder prüft noch zählt', async () => {
    await createChatMessage(frage('aus', INHALT), undefined, CHAT);
    expect((empfangen[0] as LlmChatParams).messages[0]!.content).toBe(INHALT);
    expect(zeilen()[0]).toMatchObject({ piiMode: null, piiCounts: null });
  });

  it('lokal wirkt keine Aktion, auch keine festgelegte', async () => {
    await createChatMessage(frage('lokal', INHALT), undefined, CHAT);
    expect((empfangen[0] as LlmChatParams).messages[0]!.content).toBe(INHALT);
    expect(zeilen()[0]).toMatchObject({ piiMode: null });
  });
});

// ── Rule and administration ─────────────────────────────────────────────────────────────────────────
describe('Regel und Verwaltung', () => {
  it('Schema und gemeinsame Liste kennen dieselben Aktionen', () => {
    const imSchema = llmConnectionConfigSchema.shape.piiAction.unwrap().options;
    expect([...imSchema].sort()).toEqual([...PII_ACTIONS].sort());
  });

  it('Vorgabe: extern pseudonymisieren, lokal nichts — eine Festlegung wirkt nur extern', () => {
    expect(effectivePiiAction('external', undefined)).toBe('pseudonymize');
    expect(effectivePiiAction('external', 'block')).toBe('block');
    expect(effectivePiiAction('external', 'quatsch')).toBe('pseudonymize');
    expect(effectivePiiAction('local', 'pseudonymize')).toBe('off');
  });

  it('die Verbindungsliste nennt die wirksame Aktion und woher sie stammt', async () => {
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
        pii_action: string;
        pii_action_source: string;
        file_action: string;
        file_action_source: string;
      }>
    )
      .filter((c) => c.slug !== 'env')
      .map((c) => [c.slug, c.pii_action, c.pii_action_source, c.file_action, c.file_action_source]);
    expect(liste).toEqual([
      ['extern', 'pseudonymize', 'default', 'block', 'default'],
      ['schwaerzen', 'redact', 'admin', 'block', 'default'],
      ['sperren', 'block', 'admin', 'block', 'default'],
      ['messen', 'measure', 'admin', 'block', 'default'],
      ['aus', 'off', 'admin', 'block', 'default'],
      ['lokal', 'off', 'local', 'allow', 'local'],
      ['dateien', 'pseudonymize', 'default', 'allow', 'admin'],
    ]);
  });
});

// ── Images and PDFs (ADR 0256) ──────────────────────────────────────────────────────────────────
describe('Bilder und PDFs gehen ab Werk nicht an eine externe Verbindung (ADR 0256)', () => {
  const SCAN = 'JVBERi0xLjQKJcfsj6IK'; // start of a PDF, base64
  const mitDatei = (verbindung: string, typ: 'image' | 'document' = 'document') => ({
    system: 'Lies den Beleg.',
    model: `@${verbindung}/m`,
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: `Beleg von ${EMAIL}` },
          typ === 'image'
            ? { type: 'image' as const, mediaType: 'image/png', base64: SCAN }
            : { type: 'document' as const, mediaType: 'application/pdf', base64: SCAN },
        ],
      },
    ],
  });

  it('extern ohne Festlegung: kein Aufruf, eine Meldung, eine gebuchte Abweisung', async () => {
    for (const typ of ['document', 'image'] as const) {
      queryMock.mockClear();
      await expect(
        createChatMessage(mitDatei('extern', typ), undefined, { kind: 'extract' })
      ).rejects.toMatchObject({ statusCode: 422, code: 'AI_FILES_BLOCKED' });
      expect(zeilen()).toEqual([
        expect.objectContaining({ ok: false, errorCode: 'AI_FILES_BLOCKED' }),
      ]);
    }
    expect(empfangen).toHaveLength(0);
  });

  it('auch ohne Text-Schutz: `piiAction: off` schaltet die Sperre nicht ab', async () => {
    await expect(
      createChatMessage(mitDatei('aus'), undefined, { kind: 'extract' })
    ).rejects.toMatchObject({ code: 'AI_FILES_BLOCKED' });
    expect(empfangen).toHaveLength(0);
  });

  it('auch im Strom', async () => {
    await expect(
      createChatStream(mitDatei('extern'), () => undefined, undefined, CHAT)
    ).rejects.toMatchObject({ code: 'AI_FILES_BLOCKED' });
    expect(empfangen).toHaveLength(0);
  });

  it('ausdrücklich erlaubt: die Datei geht unverändert, der Text weiter pseudonymisiert', async () => {
    antwort = () => `Absender ⟦EMAIL_1⟧`;
    const r = await createChatMessage(mitDatei('dateien'), undefined, { kind: 'extract' });
    const inhalt = (empfangen[0] as LlmChatParams).messages[0]!.content;
    expect(inhalt).toEqual([
      { type: 'text', text: 'Beleg von ⟦EMAIL_1⟧' },
      { type: 'document', mediaType: 'application/pdf', base64: SCAN },
    ]);
    expect(r.text).toBe(`Absender ${EMAIL}`);
  });

  it('lokal geht die Datei immer', async () => {
    await createChatMessage(mitDatei('lokal'), undefined, { kind: 'extract' });
    expect(empfangen).toHaveLength(1);
  });

  it('Regel: extern sperren, lokal erlauben; Schema und Liste stimmen überein', () => {
    expect(effectiveFileAction('external', undefined)).toBe('block');
    expect(effectiveFileAction('external', 'allow')).toBe('allow');
    expect(effectiveFileAction('external', 'quatsch')).toBe('block');
    expect(effectiveFileAction('local', 'block')).toBe('allow');
    const imSchema = llmConnectionConfigSchema.shape.fileAction.unwrap().options;
    expect([...imSchema].sort()).toEqual([...FILE_ACTIONS].sort());
  });
});
