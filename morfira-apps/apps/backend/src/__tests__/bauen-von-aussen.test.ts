import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Building from outside (ADR 0427) — what can be checked without a database:
 *
 * - **Every tool of the admin assistant is classified** (E31): in the build range or excluded
 *   with a reason. A new tool does not silently migrate to foreign agents.
 * - Build tools appear only in the `tools/list` of a personal access **with build approval**;
 *   excluded ones (raw SQL, permissions, deleting …) never. The input schema is the assistant's.
 * - Building happens only in a named, allowed app.
 * - The approval is set only by an instance admin in their session, only with the switch, at most 7 days (E30).
 */

let einstellungen: Record<string, string> = {};
const inserts: unknown[][] = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.instance_setting')) {
    const v = einstellungen[String(params?.[0])];
    return { rows: v === undefined ? [] : [{ value: v }] };
  }
  if (s.includes('INSERT INTO app.mcp_client')) {
    inserts.push(params ?? []);
    const bauTage = params?.[6] as number | null;
    return {
      rows: [
        {
          id: 41,
          name: params?.[0],
          scopes: [],
          app_ids: [],
          fachrolle: null,
          verantwortlich: params?.[4],
          besitzer: params?.[4],
          bauen_bis: bauTage == null ? null : new Date(Date.now() + bauTage * 86_400_000),
          is_active: true,
          expires_at: new Date(Date.now() + Number(params?.[3]) * 86_400_000),
          last_used_at: null,
          created_at: new Date(),
          revoked_at: null,
        },
      ],
    };
  }
  // Only app 5 exists.
  if (s.includes('FROM app.application WHERE id = $1')) {
    return { rows: params?.[0] === 5 ? [{ '?column?': 1 }] : [] };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { BAU_SORTIMENT, BAU_AUSGESCHLOSSEN, OHNE_APP, bauName } =
  await import('../mcp/build-tools.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
type McpClient = import('../mcp/client.js').McpClient;

const token = (extra: Record<string, unknown> = {}) =>
  `Bearer ${signToken({
    userId: 7,
    username: 'erika',
    displayName: 'Erika',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  })}`;
const ADMIN = { username: 'admin', isAdmin: true };

const PERSOENLICH: McpClient = {
  id: 41,
  name: 'claude-code',
  scopes: ['sources:read', 'records:read', 'actions:invoke'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'admin',
  person: 'admin',
};

async function verbinde(client: McpClient) {
  const server = buildAppsMcpServer(client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: 'probe', version: '1' });
  await c.connect(b);
  return c;
}

beforeEach(() => {
  einstellungen = { 'mcp.persoenliche_zugaenge': 'true', 'mcp.bauen': 'true' };
  inserts.length = 0;
  queryMock.mockClear();
});

describe('Bau-Sortiment (E31)', () => {
  const alle = AGENT_TOOLS.map((t) => t.definition.name);

  it('jedes Werkzeug des Assistenten ist eingeordnet — genau einmal', () => {
    const ohne = alle.filter((n) => !(n in BAU_SORTIMENT) && !(n in BAU_AUSGESCHLOSSEN));
    expect(ohne).toEqual([]);
    const doppelt = Object.keys(BAU_SORTIMENT).filter((n) => n in BAU_AUSGESCHLOSSEN);
    expect(doppelt).toEqual([]);
  });

  it('keine Leiche: jeder Eintrag nennt ein vorhandenes Werkzeug', () => {
    const tot = [...Object.keys(BAU_SORTIMENT), ...Object.keys(BAU_AUSGESCHLOSSEN)].filter(
      (n) => !alle.includes(n)
    );
    expect(tot).toEqual([]);
  });

  it('Roh-SQL, Daten, Rechte, Netz und Löschen sind draußen', () => {
    for (const n of [
      'query_database',
      'write_record',
      'run_action',
      'save_role',
      'set_page_roles',
      'scaffold_http_connector',
      'set_variable',
      'delete_page',
      'delete_element',
      'delete_action',
      'look_at_page',
    ]) {
      expect(BAU_SORTIMENT[n], n).toBeUndefined();
      expect(BAU_AUSGESCHLOSSEN[n], n).toBeTruthy();
    }
  });
});

describe('tools/list', () => {
  it('ohne Bau-Freigabe: kein Bau-Werkzeug', async () => {
    const c = await verbinde(PERSOENLICH);
    const namen = (await c.listTools()).tools.map((t) => t.name);
    expect(namen.filter((n) => n.startsWith('build_'))).toEqual([]);
  });

  it('mit Bau-Freigabe: das Sortiment und build_finish, nichts Ausgeschlossenes', async () => {
    const c = await verbinde({ ...PERSOENLICH, bauen: true });
    const namen = (await c.listTools()).tools.map((t) => t.name);
    for (const n of Object.keys(BAU_SORTIMENT)) expect(namen).toContain(bauName(n));
    expect(namen).toContain('build_finish');
    for (const n of Object.keys(BAU_AUSGESCHLOSSEN)) expect(namen).not.toContain(bauName(n));
  });

  it('das Eingabe-Schema ist das des Assistenten', async () => {
    const c = await verbinde({ ...PERSOENLICH, bauen: true });
    const t = (await c.listTools()).tools.find((x) => x.name === 'build_define_collection')!;
    const orig = AGENT_TOOLS.find((x) => x.definition.name === 'define_collection')!;
    const props = (
      orig.definition.input_schema as unknown as { properties: Record<string, unknown> }
    ).properties;
    // Unchanged — plus `appId` (B11), where the assistant takes it from the context.
    expect(t.inputSchema.properties).toEqual({ appId: expect.anything(), ...props });
    expect(t.description).toContain('build_finish');
  });

  it('B11: jedes Werkzeug mit App-Bezug nennt appId im Schema — Bauen und Prüfen als Pflicht', async () => {
    const c = await verbinde({ ...PERSOENLICH, bauen: true });
    const tools = (await c.listTools()).tools;
    for (const [name, art] of Object.entries(BAU_SORTIMENT)) {
      const t = tools.find((x) => x.name === bauName(name))!;
      if (OHNE_APP.has(name)) continue;
      expect(t.inputSchema.properties, name).toHaveProperty('appId');
      if (art !== 'lesen') expect(t.inputSchema.required, name).toContain('appId');
    }
    // Precisely those that lack the field at the assistant (add_element) have it now.
    const add = tools.find((x) => x.name === 'build_add_element')!;
    expect(add.inputSchema.required).toEqual(expect.arrayContaining(['appId']));
  });

  it('ein Projekt-Zugang bekommt nie Bau-Werkzeuge, auch nicht mit dem Feld', async () => {
    const c = await verbinde({ ...PERSOENLICH, person: null, bauen: true });
    const namen = (await c.listTools()).tools.map((t) => t.name);
    expect(namen.filter((n) => n.startsWith('build_'))).toEqual([]);
  });
});

describe('Bau-Wissen als MCP-instructions (ADR 0428, G7)', () => {
  it('nur ein Agent mit Bau-Freigabe bekommt sie', async () => {
    expect((await verbinde(PERSOENLICH)).getInstructions()).toBeUndefined();
    const text = (await verbinde({ ...PERSOENLICH, bauen: true })).getInstructions() ?? '';
    expect(text).toContain('About Morfira:');
    expect(text).toContain('build_finish');
  });

  it('nennt kein Werkzeug außerhalb des Bau-Sortiments', async () => {
    const text = (await verbinde({ ...PERSOENLICH, bauen: true })).getInstructions() ?? '';
    const genannt = AGENT_TOOLS.map((t) => t.definition.name).filter((n) =>
      new RegExp(`\\b${n}\\b`).test(text)
    );
    expect(genannt.length).toBeGreaterThan(3);
    expect(genannt.filter((n) => !(n in BAU_SORTIMENT))).toEqual([]);
  });
});

describe('Gebaut wird in einer genannten, erlaubten App', () => {
  it('ohne appId kein Bauen', async () => {
    const c = await verbinde({ ...PERSOENLICH, bauen: true });
    const r = await c.callTool({ name: 'build_create_page', arguments: { title: 'X' } });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('appId is required');
  });

  it('eine App außerhalb der Liste des Zugangs wird abgewiesen', async () => {
    const c = await verbinde({ ...PERSOENLICH, appIds: [9], bauen: true });
    const r = await c.callTool({ name: 'build_get_app_overview', arguments: { appId: 5 } });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('not released');
  });

  it('eine unbekannte App wird abgewiesen', async () => {
    const c = await verbinde({ ...PERSOENLICH, bauen: true });
    const r = await c.callTool({ name: 'build_list_pages', arguments: { appId: 77 } });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('Unknown app');
  });
});

describe('Die Bau-Freigabe setzt nur ein Admin in seiner Sitzung (E30)', () => {
  const anlegen = (wer: string, body: Record<string, unknown>) =>
    request(createApp()).post('/api/auth/agent-access').set('Authorization', wer).send(body);

  it('eine Person ohne Admin-Recht bekommt sie nicht', async () => {
    const res = await anlegen(token(), { name: 'Copilot', tage: 30, bauen: true });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('Only instance admins');
    expect(inserts).toHaveLength(0);
  });

  it('mit Schalter aus auch ein Admin nicht', async () => {
    einstellungen['mcp.bauen'] = 'false';
    const res = await anlegen(token(ADMIN), { name: 'Claude Code', tage: 30, bauen: true });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('turned off');
    expect(inserts).toHaveLength(0);
  });

  it('ein Admin bekommt sie, höchstens 7 Tage — auch bei 30 Tagen Zugang', async () => {
    const res = await anlegen(token(ADMIN), { name: 'Claude Code', tage: 30, bauen: true });
    expect(res.status).toBe(201);
    expect(inserts[0]?.[3]).toBe(30);
    expect(inserts[0]?.[6]).toBe(7);
    expect(res.body.data.bauenBis).toBeTruthy();
  });

  it('ohne Häkchen keine Freigabe, auch für einen Admin', async () => {
    const res = await anlegen(token(ADMIN), { name: 'Claude Code', tage: 30 });
    expect(res.status).toBe(201);
    expect(inserts[0]?.[6]).toBeNull();
  });

  it('„Mein Konto“ bietet das Häkchen nur einem Admin mit Schalter an', async () => {
    const app = createApp();
    const person = await request(app).get('/api/auth/agent-access').set('Authorization', token());
    expect(person.body.data.bauen).toBe(false);
    const admin = await request(app)
      .get('/api/auth/agent-access')
      .set('Authorization', token(ADMIN));
    expect(admin.body.data.bauen).toBe(true);
  });

  it('der Schalter gehört dem Admin', async () => {
    const res = await request(createApp())
      .put('/api/admin/mcp-settings')
      .set('Authorization', token())
      .send({ bauen: true });
    expect(res.status).toBe(403);
  });
});
