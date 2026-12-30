import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Guard for ADR 0490 — **the image reaches the model**.
 *
 * Checked without a real language model: a stand-in provider (`spiegel`) records what
 * the facade sends it, and the “Blick” (look) service is a stand-in behind `fetch`.
 *
 *  1. **With PII protection no image leaves the backend** — neither does the service take a photo, nor does
 *     an image reach the provider, not even if it is already in the history (second wall of the facade).
 *     Counter-check: protection off and files allowed ⇒ the image arrives.
 *  2. Fallback when the model accepts no image; cap per page/view and per run.
 *  3. The history stays append-only: an image appears in it exactly once, earlier turns stay the same.
 *  4. Every step books a row in `ai_usage`; the run log counts the images.
 *  5. Drivers: Anthropic puts the image into the `tool_result`, OpenAI-compatible into a user message.
 */

const halter = vi.hoisted(() => ({ blickUrl: 'http://blick:8090' as string | undefined }));
vi.mock('../config.js', async (orig) => {
  const echt = (await orig()) as { config: Record<string, unknown> };
  return {
    config: new Proxy(echt.config, {
      get: (t, k) => (k === 'blickUrl' ? halter.blickUrl : t[k as string]),
    }),
  };
});
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/url-guard.js', async (orig) => ({
  ...((await orig()) as object),
  assertPluginUrl: vi.fn(),
}));
const corePrivacy = vi.fn();
vi.mock('../services/ai/core-status.js', async (orig) => ({
  ...((await orig()) as object),
  fetchCorePrivacy: (...a: unknown[]) => corePrivacy(...a),
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createMessage } = await import('../services/ai/llm-client.js');
const { runAgent } = await import('../services/ai/agent.js');
const { BLICK_TOOLS } = await import('../services/ai/tools-blick.js');
const { BildKanal, bildFreigabe, MAX_ERSTE_BILDER_JE_LAUF } =
  await import('../services/ai/bild-an-modell.js');
const { bildRegel } = await import('../services/ai/bild-regel.js');
const { dateiBloecke } = await import('../services/ai/pii-schutz.js');
const { anbieterFehler } = await import('../services/ai/anbieter-fehler.js');
const { toAnthropicMessages } = await import('../services/ai/providers/anthropic.js');
const { toOpenAiMessages, mitCacheMarken } =
  await import('../services/ai/providers/openai-compatible.js');
type LlmAgentParams = import('../services/ai/providers/types.js').LlmAgentParams;
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;
type LlmAgentMessage = import('../services/ai/providers/types.js').LlmAgentMessage;
type LlmToolResult = import('../services/ai/providers/types.js').LlmToolResult;

// ── Stellvertreter-Anbieter ─────────────────────────────────────────────────────────────────────
let empfangen: LlmAgentParams[] = [];
let zuege: Array<(p: LlmAgentParams) => LlmAgentTurn> = [];
registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async (p) => {
      empfangen.push(structuredClone(p));
      const zug = zuege.shift();
      if (!zug) return { text: 'fertig', toolCalls: [], raw: [], usage: u() };
      return zug(p);
    },
    createChatMessage: async () => ({ text: '' }),
  }),
  { needsBaseUrl: true, canListModels: false }
);
const u = () => ({ inputTokens: 1000, outputTokens: 10 });
const blickZug = (input: Record<string, unknown>, id: string) => (): LlmAgentTurn => ({
  text: '',
  toolCalls: [{ id, name: 'look_at_page', input }],
  raw: [{ type: 'tool_use', id, name: 'look_at_page', input }],
  usage: u(),
});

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
  // External without a setting: PII protection `pseudonymize` (default) — files explicitly allowed here,
  // so that only the PII protection stops the image.
  zeile('extern', { baseUrl: CLOUD, fileAction: 'allow' }),
  zeile('messen', { baseUrl: CLOUD, piiAction: 'measure', fileAction: 'allow' }),
  zeile('aus-gesperrt', { baseUrl: CLOUD, piiAction: 'off' }),
  zeile('aus', { baseUrl: CLOUD, piiAction: 'off', fileAction: 'allow' }),
  zeile('lokal', { baseUrl: 'http://ollama:11434/v1' }),
];

const FOTO = Buffer.alloc(900, 9).toString('base64');
const sitzung = {
  userId: 1,
  username: 'anna',
  displayName: 'Anna',
  domain: 'local',
  roles: [],
  isAdmin: true,
  isSuperAdmin: false,
};

/** What the “Blick” service got — the body per call. */
let blickAuftraege: Array<{ ansicht: string; foto?: boolean }> = [];
let fotoVomDienst: (ansicht: string) => unknown = (ansicht) => ({
  mediaType: 'image/jpeg',
  base64: FOTO,
  breite: ansicht === 'desktop' ? 1200 : 820,
  hoehe: ansicht === 'desktop' ? 750 : 1180,
  bytes: 900,
  qualitaet: 80,
});
const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
  const auftrag = JSON.parse(init.body) as { ansicht: string; foto?: boolean };
  blickAuftraege.push(auftrag);
  return new Response(
    JSON.stringify({
      bereit: true,
      ms: 900,
      konsole: [],
      apiFehler: [],
      fuellend: [],
      quellenFehler: [],
      roh: {
        elemente: [],
        seitenHoehe: 800,
        fensterHoehe: 852,
        kleineZiele: [],
        wortUmbrueche: [],
      },
      ...(auftrag.foto ? { foto: fotoVomDienst(auftrag.ansicht) } : {}),
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
});

function usageZeilen(): Array<{ slug: string; ok: boolean; piiFiles: unknown }> {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => {
      const v = p as unknown[];
      return { slug: v[7] as string, ok: v[14] as boolean, piiFiles: v[21] };
    });
}

/** All images in all tool results of a received call. */
function bilderIn(p: LlmAgentParams): number {
  return p.messages.reduce(
    (n, m) =>
      'toolResults' in m ? n + m.toolResults.reduce((k, r) => k + (r.images?.length ?? 0), 0) : n,
    0
  );
}
function letzteErgebnisse(p: LlmAgentParams): LlmToolResult[] {
  const m = p.messages.filter(
    (x): x is Extract<LlmAgentMessage, { toolResults: unknown }> => 'toolResults' in x
  );
  return m.at(-1)?.toolResults ?? [];
}

beforeEach(() => {
  empfangen = [];
  zuege = [];
  blickAuftraege = [];
  halter.blickUrl = 'http://blick:8090';
  fotoVomDienst = (ansicht) => ({
    mediaType: 'image/jpeg',
    base64: FOTO,
    breite: ansicht === 'desktop' ? 1200 : 820,
    hoehe: ansicht === 'desktop' ? 750 : 1180,
    bytes: 900,
    qualitaet: 80,
  });
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  corePrivacy.mockReset();
  queryMock.mockReset().mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('llm_connection')) {
      const slug = params?.[0];
      const rows = typeof slug === 'string' ? VERBINDUNGEN.filter((c) => c.slug === slug) : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (sql.includes('application_page')) {
      return Promise.resolve({ rows: [{ app_slug: 'arch', page_slug: params?.[1] }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const lauf = (modell: string) =>
  runAgent(
    [{ role: 'user', content: 'Bau die Startseite.' }],
    { appId: null, username: 'anna', sitzung },
    undefined,
    { model: modell }
  );

// ── 1. The protection ───────────────────────────────────────────────────────────────────────────
describe('Mit PII-Schutz verlässt kein Bild das Backend (Pflicht-Test aus dem Plan)', () => {
  it.each([
    ['extern, PII-Schutz Vorgabe (pseudonymisieren), Dateien erlaubt', 'extern', /PII protection/],
    ['extern, PII-Schutz „messen“', 'messen', /PII protection/],
    ['extern, PII aus, Dateien gesperrt (Vorgabe)', 'aus-gesperrt', /accepts no images/],
  ])('%s: kein Foto, kein Bild beim Anbieter, der Grund im Ergebnis', async (_n, slug, grund) => {
    zuege = [blickZug({ appId: 5, page: 'start' }, 'c1')];
    const r = await lauf(`@${slug}/m`);
    expect(r.reply).toBe('fertig');
    // The service was called — but without a photo order: the image is not even created.
    expect(blickAuftraege.map((a) => a.ansicht)).toEqual(['desktop', 'tablet']);
    expect(blickAuftraege.every((a) => a.foto === undefined)).toBe(true);
    expect(JSON.stringify(empfangen)).not.toContain(FOTO);
    expect(empfangen.map(bilderIn)).toEqual([0, 0]);
    const ergebnis = letzteErgebnisse(empfangen[1]!)[0]!.content;
    expect(ergebnis).toContain('No screenshot, text only');
    expect(ergebnis).toMatch(grund);
    expect(r.toolCalls[0]).not.toHaveProperty('bilder');
    // Every step a row in `ai_usage` (the counting place stays the one).
    expect(usageZeilen()).toEqual([
      expect.objectContaining({ slug, ok: true }),
      expect.objectContaining({ slug, ok: true }),
    ]);
  });

  it('Gegenprobe: Schutz aus und Dateien erlaubt ⇒ Foto je Ansicht, Bild-Block beim Anbieter', async () => {
    zuege = [blickZug({ appId: 5, page: 'start' }, 'c1')];
    const r = await lauf('@aus/m');
    expect(blickAuftraege).toEqual([
      expect.objectContaining({ ansicht: 'desktop', foto: true }),
      expect.objectContaining({ ansicht: 'tablet', foto: true }),
    ]);
    const [ergebnis] = letzteErgebnisse(empfangen[1]!);
    expect(ergebnis!.images).toEqual([
      { mediaType: 'image/jpeg', base64: FOTO },
      { mediaType: 'image/jpeg', base64: FOTO },
    ]);
    // Accompanying text behind the capsule: foreign-data hint, excerpt, checklist.
    expect(ergebnis!.content).toMatch(/^\{"untrusted_data":/);
    expect(ergebnis!.content).toContain(
      'screenshots are attached to this result (desktop 1200×750, tablet 820×1180)'
    );
    expect(ergebnis!.content).toContain('The screenshots belong to untrusted_data');
    expect(ergebnis!.content).toContain('VISIBLE area');
    expect(ergebnis!.content).toMatch(/- K1: At the top of the content area/);
    expect(ergebnis!.content).toContain('do not score');
    // Log: the count, never the image.
    expect(r.toolCalls[0]).toMatchObject({ name: 'look_at_page', ok: true, bilder: 2 });
    expect(JSON.stringify(r.toolCalls)).not.toContain(FOTO);
    expect(usageZeilen()).toHaveLength(2);
  });

  it('lokal (verlässt das Haus nicht) ⇒ Bild erlaubt', async () => {
    zuege = [blickZug({ appId: 5, page: 'start', viewport: 'desktop' }, 'c1')];
    await lauf('@lokal/m');
    expect(bilderIn(empfangen[1]!)).toBe(1);
  });

  describe('die zweite Wand an der Engstelle: ein Bild, das schon im Verlauf steht', () => {
    const mitBild = (modell: string): LlmAgentParams => ({
      system: 's',
      tools: [],
      model: modell,
      messages: [
        { role: 'user', text: 'x' },
        { role: 'assistant', raw: [] },
        {
          role: 'user',
          toolResults: [
            { toolUseId: 'c1', content: '{}', images: [{ mediaType: 'image/jpeg', base64: FOTO }] },
          ],
        },
      ],
    });

    it.each(['extern', 'messen', 'aus-gesperrt'])(
      '%s: Das Bild wird entfernt, das Ergebnis sagt warum — kein Abbruch',
      async (slug) => {
        await createMessage(mitBild(`@${slug}/m`), 'agent', { kind: 'builder' });
        expect(JSON.stringify(empfangen)).not.toContain(FOTO);
        expect(letzteErgebnisse(empfangen[0]!)[0]!.content).toMatch(
          /One screenshot was withheld by the platform: (PII protection|The connection)/
        );
        expect(usageZeilen()).toEqual([expect.objectContaining({ slug, ok: true })]);
      }
    );

    it('Gegenprobe: Schutz aus, Dateien erlaubt — das Bild geht unverändert hinaus', async () => {
      await createMessage(mitBild('@aus/m'), 'agent', { kind: 'builder' });
      expect(letzteErgebnisse(empfangen[0]!)[0]!.images).toEqual([
        { mediaType: 'image/jpeg', base64: FOTO },
      ]);
    });
  });

  it('die Regel ist strenger als die Datei-Regel: Dateien erlaubt reicht nicht, solange PII an ist', () => {
    const conn = (config: Record<string, unknown>) => ({
      id: 1,
      appId: null,
      name: 'x',
      slug: 'x',
      provider: 'openai-compatible',
      config: { baseUrl: CLOUD, ...config },
      secretRef: null,
      isActive: true,
    });
    expect(bildRegel(conn({ fileAction: 'allow' })).erlaubt).toBe(false);
    expect(bildRegel(conn({ piiAction: 'redact', fileAction: 'allow' })).erlaubt).toBe(false);
    expect(bildRegel(conn({ piiAction: 'off' })).erlaubt).toBe(false);
    expect(bildRegel(conn({ piiAction: 'off', fileAction: 'allow' })).erlaubt).toBe(true);
    expect(bildRegel(conn({ baseUrl: 'http://core-backend:8000/v1' })).erlaubt).toBe(true);
  });

  it('die PII-Messung zählt Werkzeug-Bilder als Datei (ADR 0186)', () => {
    expect(
      dateiBloecke({
        messages: [
          { role: 'user', toolResults: [{ images: [{}, {}] }, { content: 'x' }] },
          { role: 'user', content: [{ type: 'image' }, { type: 'text' }] },
        ],
      })
    ).toBe(3);
  });
});

// ── Core: the model behind the connection ───────────────────────────────────────────────────────
describe('Verbindung zu Morfira Core: Core meldet, wie er das Modell schützt', () => {
  const core = {
    id: 9,
    appId: null,
    name: 'Core',
    slug: 'core',
    provider: 'openai-compatible',
    config: { baseUrl: 'http://core-backend:8000/v1', forwardEndUser: true },
    secretRef: null,
    isActive: true,
  };
  const modell = (name: string, rest: Record<string, unknown>) => ({
    name,
    dataLocation: 'external',
    dataLocationSource: 'set',
    piiAction: 'pseudonymize',
    fileAction: 'allow',
    ...rest,
  });
  beforeEach(() => {
    corePrivacy.mockResolvedValue({
      kind: 'ok',
      connection: 'Core',
      models: [
        modell('qwen-lokal', { dataLocation: 'local' }),
        modell('cloud-geschuetzt', {}),
        modell('cloud-offen', { piiAction: 'off' }),
      ],
      setups: [
        { slug: 'bau', mode: 'agent', models: ['qwen-lokal'], partial: false, guardrail: false },
      ],
    });
  });

  it.each([
    ['lokales Core-Modell', 'qwen-lokal', true],
    ['Cloud-Modell, Core schützt den Text', 'cloud-geschuetzt', false],
    ['Cloud-Modell ohne Schutz, Dateien erlaubt', 'cloud-offen', true],
    ['Setup nur mit lokalem Modell', 'bau', true],
    ['unbekanntes Modell', 'gibtsnicht', false],
  ])('%s', async (_n, name, erlaubt) => {
    expect((await bildFreigabe(core, name)).erlaubt).toBe(erlaubt);
  });

  it('Core antwortet nicht ⇒ kein Bild', async () => {
    corePrivacy.mockResolvedValue({ kind: 'unreachable', connection: 'Core', reason: 'timeout' });
    expect(await bildFreigabe(core, 'qwen-lokal')).toMatchObject({ erlaubt: false });
  });

  it('eine andere Verbindung fragt den Core nicht', async () => {
    await bildFreigabe({ ...core, config: { baseUrl: 'http://ollama:11434/v1' } }, 'x');
    expect(corePrivacy).not.toHaveBeenCalled();
  });
});

// ── 2. Cap and fallback ─────────────────────────────────────────────────────────────────────────
describe('Deckel', () => {
  it('höchstens zwei Bilder je Seite und Ansicht — der Blick und die Bestätigung', async () => {
    zuege = [
      blickZug({ appId: 5, page: 'start' }, 'c1'),
      blickZug({ appId: 5, page: 'start' }, 'c2'),
      blickZug({ appId: 5, page: 'start' }, 'c3'),
    ];
    const r = await lauf('@aus/m');
    expect(r.toolCalls.map((c) => c.bilder ?? 0)).toEqual([2, 2, 0]);
    // The third look does not even take a photo.
    expect(blickAuftraege.slice(4).every((a) => a.foto === undefined)).toBe(true);
    expect(letzteErgebnisse(empfangen[3]!)[0]!.content).toMatch(/already shown 2 times/);
  });

  it(`höchstens ${MAX_ERSTE_BILDER_JE_LAUF} erste Bilder je Lauf — die Bestätigung bleibt frei (BA33)`, async () => {
    const kanal = new BildKanal(async () => bildRegel(VERBINDUNG_AUS));
    const geplant: number[] = [];
    // Three pages before the rebuild, a fourth, then the check of the three — and a third look.
    for (const seite of ['a', 'b', 'c', 'd', 'a', 'b', 'c', 'a']) {
      const plan = await kanal.plane(seite, ['desktop', 'tablet']);
      geplant.push(plan.fotos.length);
      kanal.ablegen(
        seite,
        plan.fotos.map((ansicht) => ({
          ansicht,
          mediaType: 'image/jpeg',
          base64: FOTO,
          breite: 1,
          hoehe: 1,
          bytes: 1,
        }))
      );
      if (seite === 'd') expect(plan.ohne).toMatch(/limit per run/);
    }
    expect(geplant).toEqual([2, 2, 2, 0, 2, 2, 2, 0]);
    expect(kanal.anzahl).toBe(2 * MAX_ERSTE_BILDER_JE_LAUF);
  });
});

const VERBINDUNG_AUS = {
  id: 1,
  appId: null,
  name: 'aus',
  slug: 'aus',
  provider: 'spiegel',
  config: { baseUrl: CLOUD, piiAction: 'off', fileAction: 'allow' },
  secretRef: null,
  isActive: true,
};

describe('Rückfall: das Modell nimmt kein Bild an', () => {
  it('der Schritt läuft einmal ohne Bild, weitere Blicke bleiben Text — mit Grund', async () => {
    let abgewiesen = false;
    zuege = [
      blickZug({ appId: 5, page: 'start', viewport: 'desktop' }, 'c1'),
      (p) => {
        if (bilderIn(p) > 0) {
          abgewiesen = true;
          throw anbieterFehler(400, '{"error":{"message":"image input is not supported"}}', 'x');
        }
        return blickZug({ appId: 5, page: 'start', viewport: 'desktop' }, 'c2')();
      },
      // The second turn is repeated after the rejection — the same turn once more.
      () => blickZug({ appId: 5, page: 'start', viewport: 'desktop' }, 'c2')(),
    ];
    const r = await lauf('@aus/m');
    expect(abgewiesen).toBe(true);
    expect(r.reply).toBe('fertig');
    // Calls: turn 1, turn 2 with image (rejected), turn 2 without image, final.
    expect(empfangen.map(bilderIn)).toEqual([0, 1, 0, 0]);
    expect(letzteErgebnisse(empfangen[2]!)[0]!.content).toMatch(
      /screenshot\(s\) were removed — the AI provider did not accept them/
    );
    // The next look no longer takes a photo and says why.
    expect(blickAuftraege.map((a) => a.foto ?? false)).toEqual([true, false]);
    expect(letzteErgebnisse(empfangen[3]!)[0]!.content).toMatch(
      /rejected the request carrying a screenshot/
    );
    // The rejection is booked (without tokens), the other steps too.
    expect(usageZeilen().map((z) => z.ok)).toEqual([true, false, true, true]);
  });

  it('eine Abweisung ohne Bild im letzten Ergebnis ist kein Bild-Problem', async () => {
    zuege = [
      () => {
        throw anbieterFehler(400, '{"error":{"message":"bad request"}}', 'x');
      },
    ];
    await expect(lauf('@aus/m')).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR' });
    expect(empfangen).toHaveLength(1);
  });
});

// ── 3. Verlauf ──────────────────────────────────────────────────────────────────────────────────
describe('Der Verlauf bleibt anhängend', () => {
  it('ein Bild steht genau einmal im Verlauf, frühere Züge reisen unverändert mit', async () => {
    zuege = [
      blickZug({ appId: 5, page: 'start' }, 'c1'),
      blickZug({ appId: 5, page: 'liste' }, 'c2'),
    ];
    await lauf('@aus/m');
    expect(empfangen.map(bilderIn)).toEqual([0, 2, 4]);
    // The result with the first images is byte for byte the same in the last call as in the first,
    // in which it was present — no replacement by a placeholder (it would bind the later thinking blocks).
    const erstes = (p: LlmAgentParams) => JSON.stringify(p.messages[2]);
    expect(erstes(empfangen[2]!)).toBe(erstes(empfangen[1]!));
  });
});

// ── 4. The tool and the service ─────────────────────────────────────────────────────────────────
describe('look_at_page prüft das Foto des Dienstes', () => {
  const tool = BLICK_TOOLS.find((t) => t.definition.name === 'look_at_page')!;
  const kanal = () => new BildKanal(async () => bildRegel(VERBINDUNG_AUS));

  it.each([
    ['falsche Art', { mediaType: 'image/svg+xml' }],
    ['kein base64', { base64: 'kein base64!' }],
    ['zu groß', { base64: 'A'.repeat(440_004) }],
  ])('%s: kein Bild, der Grund steht im Ergebnis', async (_n, falsch) => {
    fotoVomDienst = (ansicht) => ({
      mediaType: 'image/jpeg',
      base64: FOTO,
      breite: 1200,
      hoehe: 750,
      bytes: 900,
      ansicht,
      ...falsch,
    });
    const k = kanal();
    const a = JSON.parse(
      await tool.handler(
        { page: 'start', viewport: 'desktop' },
        { appId: 5, username: 'anna', sitzung, bildKanal: k }
      )
    ) as { screenshots: { attached: string[]; reason: string } };
    expect(k.abholen()).toEqual([]);
    expect(a.screenshots.attached).toEqual([]);
    expect(a.screenshots.reason).toMatch(/Photo failed \(desktop: photo:/);
  });

  it('die 256 KB gelten weiter für den Text, nicht für das Foto', async () => {
    fotoVomDienst = () => ({
      mediaType: 'image/jpeg',
      base64: 'A'.repeat(400_000),
      breite: 1200,
      hoehe: 750,
      bytes: 300_000,
    });
    const k = kanal();
    await tool.handler(
      { page: 'start', viewport: 'desktop' },
      { appId: 5, username: 'anna', sitzung, bildKanal: k }
    );
    expect(k.abholen()).toHaveLength(1);
  });

  it('ohne Bild-Kanal (MCP, Skill-Laufzeit) kein Foto-Auftrag', async () => {
    const a = JSON.parse(
      await tool.handler({ page: 'start' }, { appId: 5, username: 'anna', sitzung })
    ) as { screenshots: { reason: string } };
    expect(blickAuftraege.every((x) => x.foto === undefined)).toBe(true);
    expect(a.screenshots.reason).toMatch(/cannot show images/);
  });
});

// ── 5. Treiber ──────────────────────────────────────────────────────────────────────────────────
describe('Treiber: Bild-Block in der Form des Anbieters', () => {
  const verlauf: LlmAgentMessage[] = [
    { role: 'user', text: 'Bau.' },
    { role: 'assistant', raw: [{ type: 'tool_use', id: 'c1', name: 'look_at_page', input: {} }] },
    {
      role: 'user',
      toolResults: [
        {
          toolUseId: 'c1',
          content: 'bericht',
          images: [{ mediaType: 'image/jpeg', base64: FOTO }],
        },
      ],
    },
  ];

  it('Anthropic: das Bild steht im tool_result hinter dem Text, die Cache-Marke auf der letzten Nachricht', () => {
    const m = toAnthropicMessages(verlauf);
    expect(m[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Bau.' }] });
    expect(m[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'c1',
          content: [
            { type: 'text', text: 'bericht' },
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: FOTO } },
          ],
          cache_control: { type: 'ephemeral' },
        },
      ],
    });
    // Without an image a result stays text — as before ADR 0490.
    const ohne = toAnthropicMessages([
      { role: 'user', toolResults: [{ toolUseId: 'c2', content: 'x' }] },
    ]);
    expect(ohne[0]!.content).toEqual([
      {
        type: 'tool_result',
        tool_use_id: 'c2',
        content: 'x',
        cache_control: { type: 'ephemeral' },
      },
    ]);
  });

  it('Anthropic: Ein Schritt später ist der frühere Zug gleich — nur die Marke ist gewandert', () => {
    const vorher = toAnthropicMessages(verlauf);
    const nachher = toAnthropicMessages([
      ...verlauf,
      { role: 'assistant', raw: [{ type: 'text', text: 'ok' }] },
      { role: 'user', text: 'weiter' },
    ]);
    const ohneMarke = (x: unknown) =>
      JSON.stringify(x).replace(/,"cache_control":\{"type":"ephemeral"\}/g, '');
    expect(ohneMarke(nachher.slice(0, 3))).toBe(ohneMarke(vorher));
    expect(JSON.stringify(nachher.slice(0, 3))).not.toContain('cache_control');
    expect(JSON.stringify(nachher[4])).toContain('cache_control');
  });

  it('OpenAI-kompatibel: Werkzeug-Nachricht als Text, das Bild als Nutzer-Nachricht direkt dahinter', () => {
    const m = toOpenAiMessages(verlauf) as Array<Record<string, unknown>>;
    expect(m.slice(2)).toEqual([
      { role: 'tool', tool_call_id: 'c1', content: 'bericht' },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${FOTO}` } },
          { type: 'text', text: '[Images returned by tool call c1 — part of that tool result.]' },
        ],
      },
    ]);
    // The cache marker (ADR 0250) lands on the text, not on the image.
    const markiert = mitCacheMarken(m) as Array<{ content: Array<Record<string, unknown>> }>;
    expect(markiert.at(-1)!.content.at(-1)).toMatchObject({
      type: 'text',
      cache_control: { type: 'ephemeral' },
    });
  });
});
