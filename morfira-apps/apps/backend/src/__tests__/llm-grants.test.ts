import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0223: global AI connections only after a grant; the default AI stays free.
 *
 * What is checked is the facade (`llm-client.ts`) through which every model call runs: the real
 * resolution of connection and model runs, the database is mocked, the provider is a mirror that
 * records every call. A rejection means `403 LLM_NOT_GRANTED`, **no** model call and **no** usage row.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createChatMessage, listAvailableModels, vergissModelllisten, MODELLLISTE_TTL_MS } =
  await import('../services/ai/llm-client.js');

// ── The mirror provider ──────────────────────────────────────────────────────────────────────
const aufrufe: Array<string | undefined> = [];
let listenAbrufe = 0;
registerLlmProvider(
  'freigabe-spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () => ({ text: '', toolCalls: [], raw: {} }),
    createChatMessage: async (p) => {
      aufrufe.push(p.model);
      return { text: 'ok', usage: { inputTokens: 1, outputTokens: 1 } };
    },
    listModels: async () => (
      listenAbrufe++,
      [
        { id: 'klein', kind: 'model' as const },
        { id: 'gross', kind: 'model' as const },
        { id: 'stark', kind: 'model' as const },
        { id: 'rag-setup', kind: 'setup' as const },
      ]
    ),
  }),
  { needsBaseUrl: false, canListModels: true }
);

const verbindung = (id: number, slug: string, appId: number | null, defaultModel: string) => ({
  id,
  app_id: appId,
  name: slug.toUpperCase(),
  slug,
  provider: 'freigabe-spiegel',
  config: { defaultModel },
  secret_ref: null,
  is_active: true,
});

const APP = 5;
// `haupt` is the default connection (default model `klein`); `@zweit/stark` is set as the
// function default model and therefore belongs to the default AI; `eigen` belongs to the app.
const VERBINDUNGEN = [
  verbindung(1, 'haupt', null, 'klein'),
  verbindung(2, 'zweit', null, 'z-std'),
  verbindung(3, 'eigen', APP, 'e-std'),
];
let EINSTELLUNGEN: Record<string, string> = {};
const GRUND_EINSTELLUNGEN: Record<string, string> = {
  'ai.default_connection': 'haupt',
  'ai.default_model.agent': '@zweit/stark',
};
let freigaben: Array<{ connection_slug: string; model: string | null }> = [];

function antwort(rows: unknown[] = [], rowCount = rows.length) {
  return Promise.resolve({ rows, rowCount });
}

function datenbank(sql: string, params: unknown[] = []) {
  if (sql.includes('FROM app.application_llm_grant')) {
    return antwort(params[0] === APP ? freigaben : []);
  }
  if (sql.includes('FROM app.instance_setting WHERE key = $1 OR key LIKE $2')) {
    return antwort(
      Object.entries(EINSTELLUNGEN)
        .filter(([k]) => k === 'ai.default_model' || k.startsWith('ai.default_model.'))
        .map(([key, value]) => ({ key, value }))
    );
  }
  if (sql.includes('FROM app.instance_setting WHERE key = $1')) {
    const v = EINSTELLUNGEN[String(params[0])];
    return antwort(v === undefined ? [] : [{ value: v }]);
  }
  if (sql.includes('FROM app.llm_connection WHERE slug = $1')) {
    return antwort(VERBINDUNGEN.filter((c) => c.slug === params[0]));
  }
  if (sql.includes('FROM app.llm_connection')) {
    const appId = params[0] as number | undefined;
    return antwort(
      VERBINDUNGEN.filter((c) => c.app_id === null || (appId !== undefined && c.app_id === appId))
    );
  }
  return antwort([], 0);
}

const verbrauchsZeilen = () =>
  queryMock.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO app.ai_usage')).length;
const freigabeAbfragen = () =>
  queryMock.mock.calls.filter(([sql]) => String(sql).includes('application_llm_grant')).length;

const frage = (model?: string) => ({
  system: 'Kurz.',
  messages: [{ role: 'user' as const, content: 'Hallo' }],
  ...(model ? { model } : {}),
});

beforeEach(() => {
  queryMock.mockReset().mockImplementation(datenbank);
  aufrufe.length = 0;
  freigaben = [];
  EINSTELLUNGEN = { ...GRUND_EINSTELLUNGEN };
  // No environment connection: the check should see only the connections from the database.
  delete process.env['AI_OPENAI_BASE_URL'];
  delete process.env['ANTHROPIC_API_KEY'];
  process.env['AI_PROVIDER'] = 'openai-compatible';
});

describe('Standard-KI der Instanz — frei für jede App', () => {
  it('ohne Modell: Standardverbindung mit ihrem Standardmodell', async () => {
    await expect(
      createChatMessage(frage(), 'chat', { appId: APP, kind: 'chat' })
    ).resolves.toMatchObject({ text: 'ok' });
    expect(aufrufe).toEqual([undefined]);
  });

  it('das Standardmodell ausdrücklich gewählt — mit und ohne Verbindungspräfix', async () => {
    await createChatMessage(frage('@haupt/klein'), 'chat', { appId: APP, kind: 'chat' });
    await createChatMessage(frage('klein'), 'chat', { appId: APP, kind: 'chat' });
    expect(aufrufe).toEqual(['klein', 'klein']);
  });

  it('ein instanzweit gesetztes Funktions-Standardmodell gehört dazu — auch auf einer anderen Verbindung', async () => {
    await createChatMessage(frage('@zweit/stark'), 'chat', { appId: APP, kind: 'chat' });
    expect(aufrufe).toEqual(['stark']);
  });

  it('ein globales Standardmodell überdeckt das der Verbindung — das ist dann nicht mehr frei', async () => {
    EINSTELLUNGEN['ai.default_model'] = '@haupt/mittel';
    await createChatMessage(frage(), 'chat', { appId: APP, kind: 'chat' });
    expect(aufrufe).toEqual(['mittel']);
    await expect(
      createChatMessage(frage('@haupt/klein'), 'chat', { appId: APP, kind: 'chat' })
    ).rejects.toMatchObject({ code: 'LLM_NOT_GRANTED' });
  });
});

describe('Jedes weitere Modell einer globalen Verbindung braucht die Freigabe', () => {
  it('ohne Freigabe: 403 LLM_NOT_GRANTED mit Verweis auf die Freigaben-Matrix — kein Aufruf, keine Zeile', async () => {
    const err = await createChatMessage(frage('@haupt/gross'), 'chat', {
      appId: APP,
      kind: 'chat',
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ statusCode: 403, code: 'LLM_NOT_GRANTED' });
    expect((err as Error).message).toContain('"gross"');
    expect((err as Error).message).toContain('"HAUPT"');
    expect((err as Error).message).toContain('AI models › Grants');
    expect(err).toMatchObject({
      messageKey: 'serverErrors.llmGrants.notGrantedModel',
      messageParams: { model: 'gross', connection: 'HAUPT' },
    });
    expect(aufrufe).toEqual([]);
    expect(verbrauchsZeilen()).toBe(0);
  });

  it('auch das Standardmodell einer Nicht-Standard-Verbindung ist nicht frei', async () => {
    await expect(
      createChatMessage(frage('@zweit/z-std'), 'chat', { appId: APP, kind: 'chat' })
    ).rejects.toMatchObject({ code: 'LLM_NOT_GRANTED' });
  });

  it('gilt für jede Art von Laufzeit-Aufruf (Schritt, Anreicherung, Council, Skill, Assistent)', async () => {
    for (const kind of [
      'step',
      'enrich',
      'extract',
      'council',
      'skill',
      'assistant',
      'fill',
    ] as const) {
      await expect(
        createChatMessage(frage('@haupt/gross'), undefined, { appId: APP, kind })
      ).rejects.toMatchObject({ code: 'LLM_NOT_GRANTED' });
    }
    expect(aufrufe).toEqual([]);
  });

  it('mit Freigabe genau dieses Modells: durch — ein anderes Modell bleibt gesperrt', async () => {
    freigaben = [{ connection_slug: 'haupt', model: 'gross' }];
    await createChatMessage(frage('@haupt/gross'), 'chat', { appId: APP, kind: 'chat' });
    expect(aufrufe).toEqual(['gross']);
    await expect(
      createChatMessage(frage('@haupt/rag-setup'), 'chat', { appId: APP, kind: 'chat' })
    ).rejects.toMatchObject({ code: 'LLM_NOT_GRANTED' });
  });

  it('eine Freigabe ohne Modell öffnet alle Modelle der Verbindung (Wahl beim Anwender)', async () => {
    freigaben = [{ connection_slug: 'zweit', model: null }];
    await createChatMessage(frage('@zweit/irgendein-setup'), 'chat', { appId: APP, kind: 'chat' });
    await createChatMessage(frage('@zweit/z-std'), 'chat', { appId: APP, kind: 'chat' });
    expect(aufrufe).toEqual(['irgendein-setup', 'z-std']);
  });

  it('nach dem Entzug wieder 403 — geprüft wird bei jedem Aufruf', async () => {
    freigaben = [{ connection_slug: 'haupt', model: 'gross' }];
    await createChatMessage(frage('@haupt/gross'), 'chat', { appId: APP, kind: 'chat' });
    freigaben = [];
    await expect(
      createChatMessage(frage('@haupt/gross'), 'chat', { appId: APP, kind: 'chat' })
    ).rejects.toMatchObject({ code: 'LLM_NOT_GRANTED' });
  });

  it('die Freigabe einer anderen App zählt nicht', async () => {
    freigaben = [{ connection_slug: 'haupt', model: 'gross' }];
    await expect(
      createChatMessage(frage('@haupt/gross'), 'chat', { appId: 6, kind: 'chat' })
    ).rejects.toMatchObject({ code: 'LLM_NOT_GRANTED' });
  });
});

describe('Ausnahmen — ohne Freigabe-Abfrage', () => {
  it('eigene Verbindung der App', async () => {
    await createChatMessage(frage('@eigen/x'), 'chat', { appId: APP, kind: 'chat' });
    expect(aufrufe).toEqual(['x']);
    expect(freigabeAbfragen()).toBe(0);
  });

  it('Aufruf ohne App (instanzweiter Workflow)', async () => {
    await createChatMessage(frage('@haupt/gross'), undefined, { kind: 'step' });
    expect(aufrufe).toEqual(['gross']);
    expect(freigabeAbfragen()).toBe(0);
  });

  it('der Bau-Agent des globalen Admins', async () => {
    await createChatMessage(frage('@haupt/gross'), 'agent', { appId: APP, kind: 'builder' });
    expect(aufrufe).toEqual(['gross']);
    expect(freigabeAbfragen()).toBe(0);
  });

  it('das Bild-Urteil des Prüfstands (Admin-Messinstrument, ADR 0492)', async () => {
    // Model runs 2026-11-20 (F1): `sicht` with `appId` ran into a 403 without a grant while the status
    // “Bilder erlaubt” (images allowed) reported ok; the series fizzled out with “0 calls”.
    await createChatMessage(frage('@haupt/gross'), 'agent', { appId: APP, kind: 'sicht' });
    expect(aufrufe).toEqual(['gross']);
    expect(freigabeAbfragen()).toBe(0);
  });
});

describe('Modell-Auswahl der App: nur Standard + Freigegebenes', () => {
  it('filtert die globalen Verbindungen, lässt die eigenen ganz', async () => {
    freigaben = [{ connection_slug: 'haupt', model: 'rag-setup' }];
    const ids = (await listAvailableModels(APP, { onlyUsable: true })).map((m) => m.id);
    expect(ids).toEqual([
      '@haupt/klein',
      '@haupt/rag-setup',
      '@zweit/stark',
      '@eigen/klein',
      '@eigen/gross',
      '@eigen/stark',
      '@eigen/rag-setup',
    ]);
  });

  it('ohne Filter (Bau-Agent, Instanz-Ebene) bleibt alles', async () => {
    const ids = (await listAvailableModels(APP)).map((m) => m.id);
    expect(ids).toHaveLength(12);
  });
});

describe('Modelllisten: kurz gemerkt statt bei jedem Seitenladen live (ADR 0492)', () => {
  it('zweimal laden fragt jede Verbindung einmal; nach Ablauf oder Änderung wieder', async () => {
    vergissModelllisten();
    listenAbrufe = 0;
    await listAvailableModels(APP);
    await listAvailableModels(APP);
    expect(listenAbrufe).toBe(3); // drei Verbindungen, je einmal
    vergissModelllisten();
    await listAvailableModels(APP);
    expect(listenAbrufe).toBe(6);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + MODELLLISTE_TTL_MS + 1000);
      await listAvailableModels(APP);
      expect(listenAbrufe).toBe(9);
    } finally {
      vi.useRealTimers();
    }
  });

  it('eine geänderte Konfiguration trifft nie den alten Eintrag', async () => {
    vergissModelllisten();
    listenAbrufe = 0;
    await listAvailableModels(APP);
    const vorher = VERBINDUNGEN[0]!.config;
    VERBINDUNGEN[0]!.config = { ...vorher, baseUrl: 'http://anders' } as never;
    try {
      await listAvailableModels(APP);
      expect(listenAbrufe).toBe(4);
    } finally {
      VERBINDUNGEN[0]!.config = vorher;
    }
  });
});
