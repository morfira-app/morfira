import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Guard for ADR 0450: no agent rebuilds a built-in part of Morfira** — neither the
 * admin assistant nor a foreign agent through MCP build. Both call services directly, past the lock in the
 * admin router.
 *
 * Over the class: every tool of the assistant is classified (`WERKZEUG_GEGEN_BESTANDTEIL`),
 * every building one fails against a built-in part — even if it names the app only through a page,
 * an element, an action or a connector —, and both call sites (agent loop,
 * MCP build tool) reach the check before the handler runs.
 */

const createMessageMock = vi.fn();
vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));

const BESTANDTEIL = 252;
const KUNDEN_APP = 5;
let variablen: Array<{ key: string; value: string; description: string | null }> = [];
let objektGehoert = BESTANDTEIL;
const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.startsWith('SELECT app_id FROM app.')) return { rows: [{ app_id: objektGehoert }] };
  if (s.includes('FROM app.application_variable WHERE app_id')) return { rows: variablen };
  if (s.includes('FROM app.instance_setting')) {
    const v = { 'mcp.persoenliche_zugaenge': 'true', 'mcp.bauen': 'true' }[String(params?.[0])];
    return { rows: v === undefined ? [] : [{ value: v }] };
  }
  if (s.includes('FROM app.application WHERE id = $1')) return { rows: [{ '?column?': 1 }] };
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/builder-validate.js', () => ({
  snapshotApp: vi.fn().mockResolvedValue(null),
  validateBuiltApp: vi.fn().mockResolvedValue([]),
  findBuildIssues: vi.fn().mockReturnValue([]),
  repairInstruction: vi.fn().mockReturnValue('repair'),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { WERKZEUG_GEGEN_BESTANDTEIL, pruefeWerkzeugGegenBestandteil } =
  await import('../services/ai/bestandteil-werkzeuge.js');
const { BAU_SORTIMENT, bauName } = await import('../mcp/build-tools.js');
const { setzeBestandteileFuerTest } = await import('../services/bestandteile.js');
const { runAgent } = await import('../services/ai/agent.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
type McpClient = import('../mcp/client.js').McpClient;

const alle = AGENT_TOOLS.map((t) => t.definition.name);
const bauende = Object.entries(WERKZEUG_GEGEN_BESTANDTEIL)
  .filter(([, art]) => art === 'baut')
  .map(([name]) => name);

beforeEach(() => {
  variablen = [];
  objektGehoert = BESTANDTEIL;
  queryMock.mockClear();
  createMessageMock.mockReset();
  setzeBestandteileFuerTest([[BESTANDTEIL, 'wissen']]);
});
afterEach(() => setzeBestandteileFuerTest(null));

describe('Inventar: jedes Werkzeug ist eingeordnet', () => {
  it('genau die Werkzeuge des Assistenten, keines fehlt, keine Leiche', () => {
    expect(alle.filter((n) => !(n in WERKZEUG_GEGEN_BESTANDTEIL))).toEqual([]);
    expect(Object.keys(WERKZEUG_GEGEN_BESTANDTEIL).filter((n) => !alle.includes(n))).toEqual([]);
  });

  it('jedes Bau-Werkzeug von außen ist bauend oder legt eine neue App an', () => {
    for (const [name, art] of Object.entries(BAU_SORTIMENT)) {
      if (art !== 'bauen') continue;
      expect(['baut', 'instanz'], name).toContain(WERKZEUG_GEGEN_BESTANDTEIL[name]);
    }
  });

  it('ein unbekanntes Werkzeug gilt als bauend (Voreinstellung gesperrt)', async () => {
    await expect(
      pruefeWerkzeugGegenBestandteil('erfunden', {}, { appId: BESTANDTEIL, username: 'a' })
    ).rejects.toMatchObject({ code: 'SYSTEM_APP_PROTECTED' });
  });
});

describe('Jedes bauende Werkzeug scheitert an einem Bestandteil', () => {
  it.each(bauende)('%s über die App des Laufs', async (name) => {
    await expect(
      pruefeWerkzeugGegenBestandteil(name, {}, { appId: BESTANDTEIL, username: 'a' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'SYSTEM_APP_PROTECTED' });
  });

  it.each(['pageId', 'elementId', 'actionId', 'reportId', 'connectorId'])(
    'auch wenn nur %s die App verrät',
    async (feld) => {
      await expect(
        pruefeWerkzeugGegenBestandteil(
          'update_element',
          { [feld]: 9 },
          { appId: KUNDEN_APP, username: 'a' }
        )
      ).rejects.toMatchObject({ code: 'SYSTEM_APP_PROTECTED' });
    }
  );

  it('an einer App des Betreibers baut es weiter', async () => {
    objektGehoert = KUNDEN_APP;
    for (const name of bauende) {
      await expect(
        pruefeWerkzeugGegenBestandteil(name, { pageId: 9 }, { appId: KUNDEN_APP, username: 'a' })
      ).resolves.toBeUndefined();
    }
  });

  it('Lesen, Daten und Rechte bleiben offen', async () => {
    for (const name of ['get_app_overview', 'write_record', 'save_role', 'set_page_roles']) {
      await expect(
        pruefeWerkzeugGegenBestandteil(name, {}, { appId: BESTANDTEIL, username: 'a' })
      ).resolves.toBeUndefined();
    }
  });
});

describe('Variablen: dieselbe Regel wie die Route', () => {
  const ctx = { appId: BESTANDTEIL, username: 'a' };

  it('einen Wert setzen ja, eine neue Variable nein', async () => {
    variablen = [{ key: 'WISSENS_SETUP', value: '', description: 'RAG-Setup' }];
    await expect(
      pruefeWerkzeugGegenBestandteil('set_variable', { key: 'WISSENS_SETUP', value: '@x/y' }, ctx)
    ).resolves.toBeUndefined();
    await expect(
      pruefeWerkzeugGegenBestandteil('set_variable', { key: 'NEU', value: '1' }, ctx)
    ).rejects.toMatchObject({ code: 'SYSTEM_APP_PROTECTED' });
    await expect(
      pruefeWerkzeugGegenBestandteil(
        'set_variable',
        { key: 'WISSENS_SETUP', value: '', description: 'anders' },
        ctx
      )
    ).rejects.toMatchObject({ code: 'SYSTEM_APP_PROTECTED' });
  });

  it('löschen nur den Betreiber-Schalter', async () => {
    variablen = [
      { key: 'WISSENS_SETUP', value: '', description: null },
      { key: 'AGENT_TOOLS_ENABLED', value: 'true', description: null },
    ];
    await expect(
      pruefeWerkzeugGegenBestandteil('delete_variable', { key: 'AGENT_TOOLS_ENABLED' }, ctx)
    ).resolves.toBeUndefined();
    await expect(
      pruefeWerkzeugGegenBestandteil('delete_variable', { key: 'WISSENS_SETUP' }, ctx)
    ).rejects.toMatchObject({ code: 'SYSTEM_APP_PROTECTED' });
  });
});

describe('Beide Aufrufstellen erreichen die Prüfung', () => {
  it('Admin-Assistent: das Werkzeug läuft nicht, der Agent liest den Grund', async () => {
    createMessageMock
      .mockResolvedValueOnce({
        text: '',
        toolCalls: [{ id: 't1', name: 'delete_page', input: { pageId: 9 } }],
        raw: [],
      })
      .mockResolvedValueOnce({ text: 'Geht nicht.', toolCalls: [], raw: [] });
    const result = await runAgent([{ role: 'user', content: 'lösch die Seite' }], {
      appId: BESTANDTEIL,
      username: 'admin',
    });
    const aufruf = result.toolCalls.find((c) => c.name === 'delete_page');
    expect(aufruf?.ok).toBe(false);
    expect(aufruf?.error).toContain('part of Morfira');
    // Nothing written: no deletion, no audit.
    const geschrieben = queryMock.mock.calls.some(([sql]) =>
      /^\s*(DELETE|UPDATE|INSERT)/i.test(String(sql))
    );
    expect(geschrieben).toBe(false);
  });

  it('MCP-Bauen: Fehler an den Agenten, keine Bau-Sitzung', async () => {
    const zugang: McpClient = {
      id: 41,
      name: 'claude-code',
      scopes: ['sources:read'],
      appIds: [],
      fachrolle: null,
      verantwortlich: 'admin',
      person: 'admin',
      bauen: true,
    } as McpClient;
    const server = buildAppsMcpServer(zugang);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'probe', version: '1' });
    await c.connect(b);
    const res = (await c.callTool({
      name: bauName('add_element'),
      arguments: { appId: BESTANDTEIL, pageId: 9, elementType: 'text' },
    })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain('part of Morfira');
    const sitzung = queryMock.mock.calls.some(([sql]) =>
      /INSERT INTO app\.(ai_run|mcp_bau|application_version)/i.test(String(sql))
    );
    expect(sitzung).toBe(false);
  });
});
