import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

/**
 * The dividing line of the help system (ADR 0060): **reading open, writing admin.** Before, everything
 * hung under `/api/admin` — an `editor` who may build apps got no explanation for any building block.
 * This suite is the guard that the opening does not accidentally open writing too
 * (and does not fall back again).
 */
describe('GET /api/help/:category/:typeKey (offen für jeden Angemeldeten)', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/help/element/table');
    expect(res.status).toBe(401);
  });

  it('lets a non-admin read the docs', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ category: 'element', type_key: 'table', title: 'Tabelle', content_md: '# Tabelle' }],
    });
    const res = await request(app)
      .get('/api/help/element/table')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Tabelle');
  });

  it('returns an empty default when no doc exists', async () => {
    const res = await request(app)
      .get('/api/help/action_step/query')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      category: 'action_step',
      type_key: 'query',
      content_md: '',
    });
  });

  it('rejects an unknown category', async () => {
    const res = await request(app)
      .get('/api/help/bogus/table')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/help (Index) und /api/help/search', () => {
  it('lets a non-admin list the index', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ category: 'element', type_key: 'table', title: 'Tabelle', has_content: true }],
    });
    const res = await request(app).get('/api/help').set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0].type_key).toBe('table');
  });

  it('returns [] for a too-short query', async () => {
    const res = await request(app)
      .get('/api/help/search?q=a')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('returns full-text hits for a non-admin', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ category: 'element', type_key: 'table', title: 'Tabelle', snippet: '… Spalte …' }],
    });
    const res = await request(app)
      .get('/api/help/search?q=Spalte')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0].type_key).toBe('table');
  });

  it('falls back to a substring search when full-text finds nothing', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [] }) // FTS: no hit
      .mockResolvedValueOnce({
        rows: [{ category: 'element', type_key: 'kpi', title: 'KPI', snippet: 'Kennzahl' }],
      });
    const res = await request(app)
      .get('/api/help/search?q=kpi')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0].type_key).toBe('kpi');
  });
});

describe('PUT /api/admin/help/:category/:typeKey (bleibt admin-only)', () => {
  it('is admin-only', async () => {
    const res = await request(app)
      .put('/api/admin/help/element/table')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title: 'X', content: 'y' });
    expect(res.status).toBe(403);
  });

  it('upserts a help doc (admin)', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ category: 'element', type_key: 'table', title: 'Tabelle', content_md: 'neu' }],
    });
    const res = await request(app)
      .put('/api/admin/help/element/table')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Tabelle', content: 'neu' });
    expect(res.status).toBe(200);
    expect(res.body.data.content_md).toBe('neu');
    const upsert = queryMock.mock.calls.find((c) => String(c[0]).includes('app.help_doc'));
    expect(upsert).toBeTruthy();
  });

  it('rejects an empty title (validation)', async () => {
    const res = await request(app)
      .put('/api/admin/help/element/table')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: '', content: 'y' });
    expect(res.status).toBe(400);
  });

  it('rejects an unknown category', async () => {
    const res = await request(app)
      .put('/api/admin/help/bogus/table')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'X', content: 'y' });
    expect(res.status).toBe(400);
  });
});

/**
 * Two languages (Mehrsprachigkeit AP6): every read takes the reader's language from the request
 * (`Accept-Language`, the language the interface shows) and falls back to the other one; the editor
 * asks for one exact language, and writing names the language it writes.
 */
describe('Hilfe in zwei Sprachen (AP6)', () => {
  const als = (sprache: string) => ({
    Authorization: `Bearer ${userToken}`,
    'Accept-Language': sprache,
  });
  const helpCall = () =>
    queryMock.mock.calls.find((c) => String(c[0]).includes('app.help_doc')) as
      | [string, unknown[]]
      | undefined;

  it('Index, Suche und Dokument in der Sprache der Oberfläche', async () => {
    await request(app).get('/api/help').set(als('en'));
    expect(helpCall()?.[1]).toEqual(['en']);

    queryMock.mockClear();
    await request(app).get('/api/help/search?q=table').set(als('en-GB,en;q=0.9'));
    expect(helpCall()?.[1]).toEqual(['table', 'en']);

    queryMock.mockClear();
    await request(app).get('/api/help/element/table').set(als('de'));
    expect(helpCall()?.[1]).toEqual(['element', 'table', 'de']);
  });

  it('eine Sprache ohne Hilfe-Fassung liest Englisch', async () => {
    await request(app).get('/api/help').set(als('fr'));
    expect(helpCall()?.[1]).toEqual(['en']);
  });

  it('fällt auf die andere Sprache zurück und sagt, welche es ist', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          category: 'element',
          type_key: 'kpi',
          lang: 'de',
          title: 'KPI-Karte',
          content_md: '# KPI-Karte',
          updated_at: '2026-12-09T10:00:00Z',
          updated_by: 'seed',
        },
      ],
    });
    const res = await request(app).get('/api/help/element/kpi').set(als('en'));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ lang: 'de', content_md: '# KPI-Karte' });
    expect(res.body.data.languages).toEqual([
      { lang: 'de', updated_at: '2026-12-09T10:00:00Z', updated_by: 'seed' },
    ]);
  });

  it('?lang= liefert genau diese Fassung — ohne Rückfall, für den Editor', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          category: 'element',
          type_key: 'kpi',
          lang: 'de',
          title: 'KPI-Karte',
          content_md: '# KPI-Karte',
          updated_at: '2026-12-09T10:00:00Z',
          updated_by: 'seed',
        },
      ],
    });
    const res = await request(app).get('/api/help/element/kpi?lang=en').set(als('de'));
    expect(res.body.data).toMatchObject({ lang: 'en', content_md: '', updated_at: null });
    expect(res.body.data.languages.map((l: { lang: string }) => l.lang)).toEqual(['de']);
  });

  it('weist eine unbekannte ?lang= ab', async () => {
    const res = await request(app).get('/api/help/element/kpi?lang=fr').set(als('de'));
    expect(res.status).toBe(400);
  });

  it('schreibt die genannte Sprache und protokolliert sie mit', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ category: 'element', type_key: 'table', lang: 'en', title: 'Table' }],
    });
    const res = await request(app)
      .put('/api/admin/help/element/table')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Table', content: '# Table', lang: 'en' });
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.help_doc')
    );
    expect(upsert?.[1]).toEqual(['element', 'table', 'en', 'Table', '# Table', 'admin']);
    const audit = queryMock.mock.calls.find((c) =>
      (c[1] as unknown[] | undefined)?.includes('element/table/en')
    );
    expect(audit, 'Audit-Eintrag mit Sprache in der Objekt-Kennung').toBeTruthy();
  });

  it('ohne lang bleibt es beim Deutschen (Clients von vor AP6)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ category: 'element', type_key: 'table' }] });
    await request(app)
      .put('/api/admin/help/element/table')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Tabelle', content: 'x' });
    const upsert = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.help_doc')
    );
    expect((upsert?.[1] as unknown[])[2]).toBe('de');
  });

  it('weist eine unbekannte Sprache beim Schreiben ab', async () => {
    const res = await request(app)
      .put('/api/admin/help/element/table')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'X', content: 'y', lang: 'fr' });
    expect(res.status).toBe(400);
  });
});

describe('helpLanguage', () => {
  it('nimmt eine Hilfe-Sprache, sonst Englisch', async () => {
    const { helpLanguage } = await import('../services/help.js');
    expect(helpLanguage('de-AT')).toBe('de');
    expect(helpLanguage('en')).toBe('en');
    expect(helpLanguage('fr')).toBe('en');
  });
});

/**
 * The page helps of an app as a manual (H8).
 *
 * The help menu shows the help of **one** page; whoever is getting up to speed does not want to click
 * through 32 pages one by one. The Help center so far only had building block help for the builders —
 * there was nothing for the users.
 */
describe('GET /api/help/pages/:appId (Handbuch einer App)', () => {
  it('verlangt eine Anmeldung', async () => {
    const res = await request(app).get('/api/help/pages/1');
    expect(res.status).toBe(401);
  });

  it('gibt den Mitgliedern der App die Seiten-Hilfen', async () => {
    // First the role question (the user is a viewer of the app), then the page permission (ADR 0330:
    // their app roles, the pages of the app), then the helps.
    queryMock.mockResolvedValueOnce({ rows: [{ total: '1', role: 'viewer' }], rowCount: 1 });
    queryMock.mockResolvedValueOnce({ rows: [{ name: 'viewer', level: 'viewer' }] });
    queryMock.mockResolvedValueOnce({ rows: [{ id: 5, parent_id: null, meta: {} }] });
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 5, slug: 'budgets', title: 'Budgets', help: '## Budgets\n\nGrenzen je Tag.' }],
      rowCount: 1,
    });
    const res = await request(app)
      .get('/api/help/pages/186')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { slug: 'budgets', title: 'Budgets', help: '## Budgets\n\nGrenzen je Tag.' },
    ]);
  });

  it('lässt die Hilfe einer Seite weg, die der Nutzer nicht sehen darf (ADR 0330)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    queryMock.mockResolvedValueOnce({ rows: [{ name: 'geselle', level: 'editor' }] });
    queryMock.mockResolvedValueOnce({
      rows: [
        { id: 5, parent_id: null, meta: {} },
        { id: 6, parent_id: null, meta: { roles: ['meister'] } },
      ],
    });
    queryMock.mockResolvedValueOnce({
      rows: [
        { id: 5, slug: 'baustelle', title: 'Baustelle', help: 'Zeiten buchen.' },
        { id: 6, slug: 'rechnungen', title: 'Rechnungen', help: 'Forderungen.' },
      ],
    });
    const res = await request(app)
      .get('/api/help/pages/186')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((h: { slug: string }) => h.slug)).toEqual(['baustelle']);
  });

  it('verweigert die Seiten-Hilfen einer App, in der der Nutzer keine Rolle hat (ADR 0279)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '2', role: null }], rowCount: 1 });
    const res = await request(app)
      .get('/api/help/pages/186')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('verweigert die Seiten-Hilfen einer App ohne jede Zuweisung (ADR 0299)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '0', role: null }], rowCount: 1 });
    const res = await request(app)
      .get('/api/help/pages/186')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('fragt nur nach Seiten MIT Hilfe — ein leerer Eintrag wäre schlechter als keiner', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '1', role: 'viewer' }], rowCount: 1 });
    await request(app).get('/api/help/pages/186').set('Authorization', `Bearer ${userToken}`);
    const sql = String(queryMock.mock.calls.at(-1)?.[0] ?? '');
    expect(sql).toContain("meta->>'help'");
    expect(sql.replace(/\s+/g, ' ')).toContain("coalesce(p.meta->>'help', '') <> ''");
    // Order of the menu, not alphabetical — it follows the structure of the app.
    expect(sql.replace(/\s+/g, ' ')).toContain('ORDER BY p.sort_order');
  });

  it('weist eine unsinnige Kennung ab, statt sie in die Abfrage zu lassen', async () => {
    const res = await request(app)
      .get('/api/help/pages/keine-zahl')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(400);
  });
});
