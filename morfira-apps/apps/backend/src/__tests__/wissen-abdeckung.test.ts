import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Knowledge per table and anchors without a target (Knowledge expansion M4b, ADR 0350; Core ADR-063).
 *
 * The promise: **You see which tables have knowledge, and which note hangs on something that no
 * longer exists — and an administrator can re-attach it.** Checked on the pure logic (where an
 * anchor points nowhere, what is counted), on the route (mask, view per app, call to Core) and on
 * re-attaching (only dead → existing, same level, only the admin).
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
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  connectorIdByName: (...a: unknown[]) => connectorIdByName(...a),
  requestHttpConnectorJson: (...a: unknown[]) => requestHttpConnectorJson(...a),
}));
vi.mock('../services/ai/end-user-context.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  endUserHeaders: () => ({ 'X-End-User': 'redakteurin' }),
}));

let variablen: Record<string, string> = {};
vi.mock('../services/app-variables.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  applyAppVariables: (context: ContextTree) => {
    Object.assign(context.app, { APP_SLUG: 'wissen', ...variablen });
    return Promise.resolve();
  },
}));

let elemente: string[] = [];
vi.mock('../services/seitenrecht/elemente.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  elementeDerSeiten: (_appId: number, _sicht: unknown, typen?: string[]) =>
    Promise.resolve(
      elemente
        .filter((t) => !typen || typen.includes(t))
        .map((element_type, i) => ({ id: i + 1, element_type, config: {} }))
    ),
}));

/** Per app: `'alle'` or a restricted view whose shown tables `gezeigt` names. */
let sichten: Record<number, 'alle' | 'eng'> = {};
let gezeigt: Record<number, string[]> = {};
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sichtbareSeiten: (appId: number) => Promise.resolve(sichten[appId] ?? 'alle'),
}));
vi.mock('../services/seitenrecht/tabellen.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  tabellenDerSeiten: (appId: number) =>
    Promise.resolve({
      gezeigt: new Set(gezeigt[appId] ?? []),
      anlegen: new Set(),
      aendern: new Set(),
      loeschen: new Set(),
      uploads: false,
    }),
}));

const renameAnchorsInCore = vi.fn();
vi.mock('../services/knowledge/anchor-follow.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  renameAnchorsInCore: (...a: unknown[]) => renameAnchorsInCore(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { parseAnchor } = await import('../services/knowledge/anchors.js');
const { deadRoot, deadGroups, coverageOf, candidatesFor } = await import(
  '../services/knowledge/coverage.js'
);
type Inventar = import('../services/knowledge/coverage.js').Inventar;

const app = createApp();
const tokenFuer = (isAdmin: boolean) =>
  signToken({
    userId: isAdmin ? 1 : 2,
    username: isAdmin ? 'admin' : 'redakteurin',
    displayName: 'X',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });
const ALS_REDAKTEURIN = { Authorization: `Bearer ${tokenFuer(false)}` };
const ALS_ADMIN = { Authorization: `Bearer ${tokenFuer(true)}` };
const EINGERICHTET = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };

/** Dach (id 1): auftraege with nr/dachart, kunden with name. Lager (id 2): artikel. Wissen (id 9): nothing. */
const INVENTAR_ZEILEN = [
  { id: 1, slug: 'dach', name: 'Dach', collection: 'auftraege', fields: [{ name: 'nr' }, { name: 'dachart' }] },
  { id: 1, slug: 'dach', name: 'Dach', collection: 'kunden', fields: [{ name: 'name' }] },
  { id: 2, slug: 'lager', name: 'Lager', collection: 'artikel', fields: [{ name: 'sku' }] },
  { id: 9, slug: 'wissen', name: 'Wissen', collection: null, fields: null },
];

function inventar(): Inventar {
  const apps: Inventar['apps'] = new Map();
  for (const r of INVENTAR_ZEILEN) {
    const a = apps.get(r.slug) ?? { id: r.id, name: r.name, tables: new Map() };
    if (r.collection) a.tables.set(r.collection, new Set((r.fields ?? []).map((f) => f.name)));
    apps.set(r.slug, a);
  }
  return { apps };
}

let rollenVon: number[] = [];
let zaehlung: Array<{ value: string; count: number }> = [];
let notizenJe: Record<string, Array<{ id: string; title: string }>> = {};

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string) => {
    if (/SELECT app_id FROM app\.application_user_role WHERE username/.test(sql)) {
      return Promise.resolve({ rows: rollenVon.map((app_id) => ({ app_id })) });
    }
    if (/application_user_role/.test(sql)) return alsMitglied();
    if (/LEFT JOIN app\.application_record_schema/.test(sql)) {
      return Promise.resolve({ rows: INVENTAR_ZEILEN });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  connectorIdByName.mockReset().mockResolvedValue(7);
  requestHttpConnectorJson.mockReset().mockImplementation((_a: number, _c: number, opts: { path: string }) => {
    const url = new URL(opts.path, 'http://core');
    if (url.pathname === '/api/v1/notes/properties') return Promise.resolve({ status: 200, data: zaehlung });
    if (url.pathname === '/api/v1/notes') {
      const wert = (url.searchParams.get('property') ?? '').replace(/^data_ref=/, '');
      return Promise.resolve({ status: 200, data: notizenJe[wert] ?? [] });
    }
    return Promise.resolve({ status: 404, data: {} });
  });
  renameAnchorsInCore.mockReset().mockResolvedValue({ status: 'done', notes: 2, unproven: 0 });
  variablen = { ...EINGERICHTET };
  elemente = ['knowledge-coverage'];
  sichten = {};
  gezeigt = {};
  rollenVon = [1, 2, 9];
  zaehlung = [];
  notizenJe = {};
});

// ─────────────────────────────────────────────────────────────────── where an anchor points nowhere

describe('tote Anker', () => {
  const inv = inventar();

  it('zerlegt jede Ebene — und nichts, was Core nicht als Anker versteht', () => {
    expect(parseAnchor('app:dach')).toEqual({ slug: 'dach' });
    expect(parseAnchor('app:dach/auftraege/dachart')).toEqual({
      slug: 'dach',
      table: 'auftraege',
      field: 'dachart',
    });
    expect(parseAnchor('app:dach/auftraege#Müller GmbH')).toEqual({
      slug: 'dach',
      table: 'auftraege',
      recordKey: 'Müller GmbH',
    });
    for (const kaputt of ['dach/auftraege', 'app:Dach', 'app:dach/Auftraege', 'app:dach/a/b/c', 'app:']) {
      expect(parseAnchor(kaputt), kaputt).toBeNull();
    }
  });

  it('meldet die kürzeste tote Stelle: App, sonst Tabelle, sonst Feld', () => {
    expect(deadRoot('app:alt/auftraege#A-1', inv)).toEqual({ anchor: 'app:alt', reason: 'app' });
    expect(deadRoot('app:dach/auftrag/dachart', inv)).toEqual({
      anchor: 'app:dach/auftrag',
      reason: 'table',
    });
    expect(deadRoot('app:dach/auftraege/dachform', inv)).toEqual({
      anchor: 'app:dach/auftraege/dachform',
      reason: 'field',
    });
    expect(deadRoot(' dach/auftraege ', inv)).toEqual({ anchor: 'dach/auftraege', reason: 'form' });
  });

  it('ein Datensatz ist nie tot — ein gelöschter Auftrag macht das Wissen nicht falsch', () => {
    expect(deadRoot('app:dach/auftraege#A-gibt-es-nicht-mehr', inv)).toBeNull();
    expect(deadRoot('app:dach', inv)).toBeNull();
    expect(deadRoot('app:dach/auftraege/dachart', inv)).toBeNull();
  });

  it('fasst alle Werte unter ihrer toten Stelle zusammen, die Stelle selbst zuerst', () => {
    const g = deadGroups(
      [
        { value: 'app:alt/auftraege#A-1', count: 1 },
        { value: 'app:alt/auftraege', count: 2 },
        { value: 'app:alt', count: 2 },
        { value: 'app:dach/auftraege', count: 4 },
        { value: 'kaputt', count: 1 },
        { value: 'app:dach/auftrag', count: 1 },
      ],
      inv
    );
    expect(g.map((x) => [x.anchor, x.reason])).toEqual([
      ['app:alt', 'app'],
      ['app:dach/auftrag', 'table'],
      ['kaputt', 'form'],
    ]);
    expect(g[0]!.values).toEqual(['app:alt', 'app:alt/auftraege#A-1', 'app:alt/auftraege']);
  });

  it('bietet zum Umhängen Stellen derselben Ebene an, Tabellen der eigenen App zuerst', () => {
    expect(candidatesFor({ anchor: 'app:dach/auftrag', reason: 'table' }, inv)).toEqual([
      'app:dach/auftraege',
      'app:dach/kunden',
      'app:lager/artikel',
    ]);
    expect(candidatesFor({ anchor: 'app:dach/auftraege/dachform', reason: 'field' }, inv)).toEqual([
      'app:dach/auftraege/nr',
      'app:dach/auftraege/dachart',
    ]);
    expect(candidatesFor({ anchor: 'app:alt', reason: 'app' }, inv)).toEqual([
      'app:dach',
      'app:lager',
      'app:wissen',
    ]);
    expect(candidatesFor({ anchor: 'kaputt', reason: 'form' }, inv)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────── what is counted

describe('Abdeckung je Tabelle', () => {
  const inv = inventar();
  const alles = new Map<string, 'all' | Set<string>>([
    ['dach', 'all'],
    ['lager', 'all'],
  ]);

  it('zählt Notizen an der Tabelle, an Feldern und die Datensätze mit Wissen', () => {
    const r = coverageOf(
      [
        { value: 'app:dach', count: 5 },
        { value: 'app:dach/auftraege', count: 5 },
        { value: 'app:dach/auftraege/dachart', count: 2 },
        { value: 'app:dach/auftraege#A-1042', count: 2 },
        { value: 'app:dach/auftraege#A-1043', count: 1 },
      ],
      inv,
      alles
    );
    expect(r).toMatchObject({ tables: 3, withKnowledge: 1 });
    const auftraege = r.apps[0]!.tables.find((t) => t.table === 'auftraege');
    expect(auftraege).toEqual({
      table: 'auftraege',
      notes: 5,
      fieldCount: 2,
      fields: [{ name: 'dachart', notes: 2 }],
      records: 2,
    });
    expect(r.apps[0]!.tables.find((t) => t.table === 'kunden')).toMatchObject({ notes: 0, records: 0 });
  });

  it('eine Notiz von Hand, die nur ein Feld nennt, ist trotzdem Wissen zur Tabelle', () => {
    const r = coverageOf([{ value: 'app:lager/artikel/sku', count: 1 }], inv, alles);
    expect(r.withKnowledge).toBe(1);
  });

  it('zeigt nur, was die Person je App sehen darf — keine App ohne Rolle, keine verborgene Tabelle', () => {
    const r = coverageOf(
      [{ value: 'app:lager/artikel', count: 3 }],
      inv,
      new Map<string, 'all' | Set<string>>([['dach', new Set(['auftraege'])]])
    );
    expect(r.apps.map((a) => [a.slug, a.tables.map((t) => t.table)])).toEqual([['dach', ['auftraege']]]);
    expect(r).toMatchObject({ tables: 1, withKnowledge: 0 });
  });
});

// ─────────────────────────────────────────────────────────────────── the route

describe('GET /api/apps/:appId/knowledge/coverage', () => {
  it('nur, wo ein Abdeckungs-Element auf einer sichtbaren Seite steht', async () => {
    elemente = ['knowledge-context'];
    const res = await request(app).get('/api/apps/9/knowledge/coverage').set(ALS_REDAKTEURIN);
    expect(res.status).toBe(403);
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('sagt, wenn kein Wissen eingerichtet ist, statt Core zu fragen', async () => {
    variablen = {};
    const res = await request(app).get('/api/apps/9/knowledge/coverage').set(ALS_REDAKTEURIN);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ configured: false, apps: [], dead: [] });
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('fragt Core nach der Zählung je Anker — mit der Identität des Menschen', async () => {
    zaehlung = [
      { value: 'app:dach/auftraege', count: 3 },
      { value: 'app:dach/auftrag', count: 1 },
    ];
    notizenJe = { 'app:dach/auftrag': [{ id: 'n1', title: 'Regiestunden' }] };
    const res = await request(app).get('/api/apps/9/knowledge/coverage').set(ALS_REDAKTEURIN);
    expect(res.status).toBe(200);
    const [, connector, opts] = requestHttpConnectorJson.mock.calls[0]! as [
      number,
      number,
      { path: string; headers: Record<string, string> },
    ];
    expect(connector).toBe(7);
    expect(opts.path).toBe('/api/v1/notes/properties?collection=wissen&key=data_ref');
    expect(opts.headers).toEqual({ 'X-End-User': 'redakteurin' });
    expect(res.body.data).toMatchObject({ configured: true, tables: 3, withKnowledge: 1 });
    expect(res.body.data.dead).toEqual([
      {
        anchor: 'app:dach/auftrag',
        reason: 'table',
        notes: [{ id: 'n1', title: 'Regiestunden' }],
        more: false,
      },
    ]);
    // Whoever may not re-attach does not get a list of all tables of the instance.
    expect(res.body.data.canRetarget).toBe(false);
  });

  it('verengt je App auf die gezeigten Tabellen, und Apps ohne Rolle fehlen', async () => {
    rollenVon = [1];
    sichten = { 1: 'eng' };
    gezeigt = { 1: ['kunden'] };
    const res = await request(app).get('/api/apps/9/knowledge/coverage').set(ALS_REDAKTEURIN);
    expect(res.status).toBe(200);
    expect(
      (res.body.data.apps as Array<{ slug: string; tables: Array<{ table: string }> }>).map((a) => [
        a.slug,
        a.tables.map((t) => t.table),
      ])
    ).toEqual([['dach', ['kunden']]]);
  });

  it('der Admin sieht alle Tabellen und bekommt zu jedem toten Anker die Auswahl', async () => {
    zaehlung = [{ value: 'app:dach/auftraege/dachform', count: 1 }];
    notizenJe = { 'app:dach/auftraege/dachform': [{ id: 'n2', title: 'Biberschwanz' }] };
    const res = await request(app).get('/api/apps/9/knowledge/coverage').set(ALS_ADMIN);
    expect(res.status).toBe(200);
    expect(res.body.data.canRetarget).toBe(true);
    expect(res.body.data.tables).toBe(3);
    expect(res.body.data.dead[0].candidates).toEqual([
      'app:dach/auftraege/nr',
      'app:dach/auftraege/dachart',
    ]);
  });
});

// ─────────────────────────────────────────────────────────────────── re-attaching

describe('POST /api/apps/:appId/knowledge/coverage/retarget', () => {
  const umhaengen = (body: Record<string, string>, wer = ALS_ADMIN) =>
    request(app).post('/api/apps/9/knowledge/coverage/retarget').set(wer).send(body);

  it('nur der Admin — es schreibt in jede Notiz, auch in private', async () => {
    const res = await umhaengen({ from: 'app:dach/auftrag', to: 'app:dach/auftraege' }, ALS_REDAKTEURIN);
    expect(res.status).toBe(403);
    expect(renameAnchorsInCore).not.toHaveBeenCalled();
  });

  it('hängt einen toten Anker an eine vorhandene Stelle derselben Ebene', async () => {
    const res = await umhaengen({ from: 'app:dach/auftrag', to: 'app:dach/auftraege' });
    expect(res.status).toBe(200);
    expect(renameAnchorsInCore).toHaveBeenCalledWith('app:dach/auftrag', 'app:dach/auftraege');
    expect(res.body.data).toEqual({ status: 'done', notes: 2, unproven: 0 });
  });

  it('einen lebenden Anker nicht — den zieht das Umbenennen selbst mit', async () => {
    const res = await umhaengen({ from: 'app:dach/kunden', to: 'app:dach/auftraege' });
    expect(res.status).toBe(409);
    // Not the deeper place under a dead one either: re-attaching happens at the dead place.
    const tiefer = await umhaengen({ from: 'app:alt/auftraege', to: 'app:dach/auftraege' });
    expect(tiefer.status).toBe(409);
    expect(renameAnchorsInCore).not.toHaveBeenCalled();
  });

  it('nur an etwas Vorhandenes und nur auf derselben Ebene', async () => {
    expect((await umhaengen({ from: 'app:dach/auftrag', to: 'app:dach/gibtsnicht' })).status).toBe(400);
    expect((await umhaengen({ from: 'app:dach/auftrag', to: 'app:dach/auftraege/nr' })).status).toBe(400);
    expect((await umhaengen({ from: 'app:dach/auftrag', to: 'app:dach/auftraege#A-1' })).status).toBe(400);
    expect(renameAnchorsInCore).not.toHaveBeenCalled();
  });

  it('meldet, wenn Core nicht umhängen konnte', async () => {
    renameAnchorsInCore.mockResolvedValue({ status: 'failed', reason: 'HTTP 503' });
    const res = await umhaengen({ from: 'app:alt', to: 'app:dach' });
    expect(res.status).toBe(502);
    expect(res.body.message).toContain('HTTP 503');
  });
});
