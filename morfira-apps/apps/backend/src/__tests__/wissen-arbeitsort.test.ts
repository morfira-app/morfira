import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Knowledge at the workplace (Knowledge expansion M4, ADR 0349; Core ADR-063).
 *
 * The promise: **Next to the order stands what is noted about this order, this roof type and this
 * table — and it stays attached when something is renamed.** Checked on the route (mask, address,
 * call to Core), on the assistant (consultation) and on following along when renaming.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const connectorIdByName = vi.fn();
const requestHttpConnectorJson = vi.fn();
const fetchHttpConnectorJson = vi.fn();
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  connectorIdByName: (...a: unknown[]) => connectorIdByName(...a),
  requestHttpConnectorJson: (...a: unknown[]) => requestHttpConnectorJson(...a),
  fetchHttpConnectorJson: (...a: unknown[]) => fetchHttpConnectorJson(...a),
}));
vi.mock('../services/ai/end-user-context.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  endUserHeaders: () => ({ 'X-End-User': 'geselle' }),
}));

let variablen: Record<string, string> = {};
vi.mock('../services/app-variables.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  applyAppVariables: (context: ContextTree) => {
    Object.assign(context.app, { APP_SLUG: 'dach', ...variablen });
    return Promise.resolve();
  },
}));

let elemente: Array<Record<string, unknown>> = [];
vi.mock('../services/seitenrecht/elemente.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  elementeDerSeiten: (_appId: number, _sicht: unknown, typen: string[]) =>
    Promise.resolve(
      typen.includes('knowledge-context')
        ? elemente.map((config, i) => ({ id: i + 1, element_type: 'knowledge-context', config }))
        : []
    ),
}));
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sichtbareSeiten: () => Promise.resolve('alle'),
}));

const listLlmConnections = vi.fn();
const buildProviderConfig = vi.fn();
vi.mock('../services/ai/llm-connections.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  listLlmConnections: (...a: unknown[]) => listLlmConnections(...a),
  buildProviderConfig: (...a: unknown[]) => buildProviderConfig(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { anchorsFor, anchorFrontmatter, levelOf } = await import('../services/knowledge/anchors.js');
const { searchKnowledge } = await import('../services/assistant/knowledge-search.js');
const { renameAnchorsInCore } = await import('../services/knowledge/anchor-follow.js');
const { rewriteCollectionName } = await import('../services/records/collection-rename.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'geselle',
  displayName: 'Geselle',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});
const auth = { Authorization: `Bearer ${token}` };
const EINGERICHTET = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };

function notiz(id: string, title: string, data_ref: string[]) {
  return { id, title, folder: null, visibility: 'shared', properties: { data_ref } };
}
const ID = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql)) return alsMitglied();
    if (/SELECT slug FROM app\.application WHERE id/.test(sql)) {
      return Promise.resolve({ rows: [{ slug: 'dach' }] });
    }
    if (/SELECT slug FROM app\.application WHERE db_schema/.test(sql)) {
      return Promise.resolve({ rows: params[0] === 'stamm' ? [{ slug: 'stammdaten' }] : [] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  connectorIdByName.mockReset().mockResolvedValue(7);
  requestHttpConnectorJson.mockReset();
  fetchHttpConnectorJson.mockReset();
  listLlmConnections.mockReset();
  buildProviderConfig.mockReset();
  variablen = { ...EINGERICHTET };
  elemente = [{ collection: 'auftraege' }];
});

// ─────────────────────────────────────────────────────────────────── the address

describe('der Anker', () => {
  it('schreibt jede Ebene aus — die Tabelle findet so Feld und Datensatz mit', () => {
    const t = { slug: 'dach', table: 'auftraege' };
    expect(anchorsFor({ ...t, recordKey: 'A-1042' })).toEqual([
      'app:dach',
      'app:dach/auftraege',
      'app:dach/auftraege#A-1042',
    ]);
    // Field and record at the same time do not exist: a note on the field applies to all records.
    expect(anchorsFor({ ...t, field: 'dachart', recordKey: 'A-1' })).toHaveLength(3);
    expect(anchorsFor({ ...t, field: 'dachart' })).toContain('app:dach/auftraege/dachart');
    expect(anchorFrontmatter(['app:dach/auftraege#A-1'])).toBe(
      '---\ndata_ref:\n  - "app:dach/auftraege#A-1"\n---\n'
    );
  });

  it('liest, wie genau eine Notiz hängt', () => {
    const t = { slug: 'dach', table: 'auftraege', recordKey: 'A-1' };
    expect(levelOf({ data_ref: ['app:dach/auftraege', 'app:dach/auftraege#A-1'] }, t)?.level).toBe(
      'record'
    );
    expect(levelOf({ data_ref: ['app:dach/auftraege', 'app:dach/auftraege/dachart'] }, t)).toEqual(
      { level: 'field', fields: ['dachart'] }
    );
    expect(levelOf({ data_ref: 'app:dach/auftraege' }, t)?.level).toBe('table');
    // A note on a different record of the same table does not belong here — not even as knowledge
    // on the table (in the walkthrough "Bäckerei Hahn" showed up at the daycare order).
    expect(levelOf({ data_ref: ['app:dach/auftraege', 'app:dach/auftraege#A-2'] }, t)).toBeNull();
    const liste = { slug: 'dach', table: 'auftraege' };
    expect(levelOf({ data_ref: ['app:dach/auftraege', 'app:dach/auftraege#A-2'] }, liste)).toBeNull();
    expect(levelOf({ data_ref: ['app:dach/kunden'] }, t)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────── the route

describe('GET /knowledge/context — Wissen zum Kontext', () => {
  it('fragt nur, wenn ein Element der App diese Tabelle zeigt (die Maske ist die Berechtigung)', async () => {
    elemente = [{ collection: 'kunden' }];
    const res = await request(app)
      .get('/api/apps/1/knowledge/context?collection=auftraege')
      .set(auth);
    expect(res.status).toBe(403);
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('holt Datensatz- und Tabellen-Wissen mit der Identität des Menschen, der genaueste zuerst', async () => {
    requestHttpConnectorJson.mockImplementation((_a: number, _c: number, r: { path: string }) => {
      const path = decodeURIComponent(r.path);
      if (path.includes('data_ref=app:dach/auftraege#A-1')) {
        return Promise.resolve({
          status: 200,
          data: [notiz(ID(1), 'Nur vormittags', ['app:dach/auftraege', 'app:dach/auftraege#A-1'])],
        });
      }
      // The table list is capped (50, by title) — the note on the record may be missing from it.
      // Hence the separate query on the record.
      return Promise.resolve({
        status: 200,
        data: [
          notiz(ID(2), 'Abrechnung', ['app:dach/auftraege']),
          notiz(ID(3), 'Biber', ['app:dach/auftraege', 'app:dach/auftraege/dachart']),
        ],
      });
    });
    const res = await request(app)
      .get('/api/apps/1/knowledge/context?collection=auftraege&recordKey=A-1')
      .set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.configured).toBe(true);
    expect(res.body.data.anchor).toBe('app:dach/auftraege#A-1');
    expect(res.body.data.notes.map((n: { title: string }) => n.title)).toEqual([
      'Nur vormittags',
      'Biber',
      'Abrechnung',
    ]);
    const [appId, connectorId, req] = requestHttpConnectorJson.mock.calls[0]!;
    expect([appId, connectorId]).toEqual([1, 7]);
    expect(req.headers).toEqual({ 'X-End-User': 'geselle' });
    expect(decodeURIComponent(req.path)).toContain('collection=wissen');
  });

  it('ohne eingerichtetes Wissen sagt es das — und fragt Core gar nicht', async () => {
    variablen = {};
    const res = await request(app)
      .get('/api/apps/1/knowledge/context?collection=auftraege')
      .set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ configured: false, notes: [] });
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('eine Tabelle einer anderen App hängt an jener App; kein Name, kein Pfad', async () => {
    elemente = [{ collection: '${params.tabelle}' }];
    requestHttpConnectorJson.mockResolvedValue({ status: 200, data: [] });
    const res = await request(app)
      .get('/api/apps/1/knowledge/context?collection=stamm.kunden')
      .set(auth);
    expect(res.body.data.anchor).toBe('app:stammdaten/kunden');
    for (const bad of ['../lohn', 'Auftraege', 'a/b']) {
      const r = await request(app)
        .get(`/api/apps/1/knowledge/context?collection=${encodeURIComponent(bad)}`)
        .set(auth);
      expect(r.status, bad).toBe(400);
    }
  });

  it('liefert eine Notiz zum Lesen nur, wenn sie hierher gehört', async () => {
    requestHttpConnectorJson.mockResolvedValue({
      status: 200,
      data: { ...notiz(ID(4), 'Lohn', ['app:lohn/gehaelter']), body_md: '# Lohn\n\nGeheim' },
    });
    const res = await request(app)
      .get(`/api/apps/1/knowledge/context/notes/${ID(4)}?collection=auftraege`)
      .set(auth);
    expect(res.status).toBe(404);

    requestHttpConnectorJson.mockResolvedValue({
      status: 200,
      data: {
        ...notiz(ID(2), 'Abrechnung', ['app:dach/auftraege']),
        body_md: '---\ndata_ref: ["app:dach/auftraege"]\n---\n# Abrechnung\n\nNach Aufmaß.',
      },
    });
    const ok = await request(app)
      .get(`/api/apps/1/knowledge/context/notes/${ID(2)}?collection=auftraege`)
      .set(auth);
    expect(ok.status).toBe(200);
    // Without frontmatter and without the heading that only repeats the title.
    expect(ok.body.data.bodyMd).toBe('Nach Aufmaß.');
  });
});

describe('POST /knowledge/context/notes — Notiz am Arbeitsort anlegen', () => {
  it('nur, wo das Element es anbietet', async () => {
    elemente = [{ collection: 'auftraege', allowCreate: false }];
    const res = await request(app)
      .post('/api/apps/1/knowledge/context/notes')
      .set(auth)
      .send({ collection: 'auftraege', title: 'Neu' });
    expect(res.status).toBe(403);
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('legt die Notiz mit allen Ankern und dem Titel als Überschrift an', async () => {
    requestHttpConnectorJson.mockResolvedValue({ status: 201, data: { id: ID(5), title: 'Lärm' } });
    const res = await request(app)
      .post('/api/apps/1/knowledge/context/notes')
      .set(auth)
      .send({ collection: 'auftraege', recordKey: 'A-1', title: 'Lärm' });
    expect(res.status).toBe(201);
    expect(res.body.data.id).toBe(ID(5));
    const req = requestHttpConnectorJson.mock.calls[0]![2] as {
      method: string;
      path: string;
      body: { collection: string; body_md: string; visibility: string };
    };
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/api/v1/notes');
    expect(req.body.collection).toBe('wissen');
    expect(req.body.visibility).toBe('shared');
    expect(req.body.body_md).toBe(
      '---\ndata_ref:\n  - "app:dach"\n  - "app:dach/auftraege"\n  - "app:dach/auftraege#A-1"\n---\n# Lärm\n\n'
    );
  });
});

// ─────────────────────────────────────────────────────────────────── the assistant

describe('Anwender-Assistent — das Wissen der App kommt zuerst', () => {
  it('sucht erst an der App, dann überall, ohne Doppelte', async () => {
    fetchHttpConnectorJson.mockImplementation((_a: number, _c: number, pfad: string) =>
      Promise.resolve(
        decodeURIComponent(pfad).includes('property=data_ref=app:dach')
          ? [{ id: 'a', title: 'Regie in der Dach-App' }]
          : [
              { id: 'b', title: 'Regie im Lager' },
              { id: 'a', title: 'Regie in der Dach-App' },
            ]
      )
    );
    const context = {
      user: { USERNAME: 'geselle' },
      page: { elements: {} },
      app: { ...EINGERICHTET, APP_SLUG: 'dach' },
    } as unknown as ContextTree;
    const r = await searchKnowledge(1, context, 'Regiestunden');
    expect(r.hits).toEqual([
      { title: 'Regie in der Dach-App', anchored: true },
      { title: 'Regie im Lager' },
    ]);
  });
});

// ─────────────────────────────────────────────────────────────────── umbenennen

describe('Umbenennen zieht die Anker mit', () => {
  const core = {
    name: 'Morfira Core',
    provider: 'openai-compatible',
    config: { forwardEndUser: true },
  };

  it('fragt die Core-Verbindung der Instanz mit ihrem Schlüssel und der Identität', async () => {
    listLlmConnections.mockResolvedValue([core]);
    buildProviderConfig.mockResolvedValue({ baseUrl: 'http://core:8000/v1/', apiKey: 'k' });
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ notes: 3, unproven: 1 }), { status: 200 })
    );
    const r = await renameAnchorsInCore('app:dach/auftraege', 'app:dach/auftrag', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r).toEqual({ status: 'done', notes: 3, unproven: 1 });
    const [url, init] = fetchImpl.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('http://core:8000/v1/morfira/anchors/rename');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer k', 'X-End-User': 'geselle' });
    expect(JSON.parse(String(init.body))).toEqual({
      from: 'app:dach/auftraege',
      to: 'app:dach/auftrag',
      dry_run: false,
    });
  });

  it('meldet, statt zu werfen — das Umbenennen in Apps steht schon fest', async () => {
    listLlmConnections.mockResolvedValue([]);
    expect(await renameAnchorsInCore('app:a', 'app:b')).toEqual({ status: 'no-core' });
    listLlmConnections.mockResolvedValue([core]);
    buildProviderConfig.mockResolvedValue({ baseUrl: 'http://core:8000/v1', apiKey: 'k' });
    const verboten = vi.fn().mockResolvedValue(new Response('{}', { status: 403 }));
    expect(
      await renameAnchorsInCore('app:a', 'app:b', { fetchImpl: verboten as unknown as typeof fetch })
    ).toEqual({ status: 'failed', reason: 'HTTP 403' });
    const kaputt = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    expect(
      await renameAnchorsInCore('app:a', 'app:b', { fetchImpl: kaputt as unknown as typeof fetch })
    ).toEqual({ status: 'failed', reason: 'ECONNREFUSED' });
  });

  it('das Element wandert beim Umbenennen der Tabelle mit', () => {
    const r = rewriteCollectionName(
      { collection: 'filme', field: 'genre' },
      { appId: 1, schema: 'kino', from: 'filme', to: 'kinofilme' },
      { ownerAppId: 1, elementType: 'knowledge-context' }
    );
    expect(r.value).toEqual({ collection: 'kinofilme', field: 'genre' });
  });

  /**
   * GUARD: Every rename service updates the anchors — in the service, not in the route, so that
   * editor, agent and DDL script do the same ("protection armed at only one entrance").
   */
  it('alle drei Dienste rufen das Nachziehen', () => {
    const src = (p: string) =>
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', p), 'utf8');
    const body = (text: string, start: string) => {
      const i = text.indexOf(start);
      expect(i, start).toBeGreaterThanOrEqual(0);
      return text.slice(i, text.indexOf('\n}\n', i));
    };
    const ddl = src('services/records/ddl.ts');
    expect(body(ddl, 'export async function applyCollectionSchema(')).toContain(
      'followFieldRenames('
    );
    expect(body(ddl, 'export async function renameCollection(')).toContain('followTableRename(');
    expect(body(src('services/app-rename.ts'), 'export async function renameApp(')).toContain(
      'followSlugRename('
    );
  });
});
