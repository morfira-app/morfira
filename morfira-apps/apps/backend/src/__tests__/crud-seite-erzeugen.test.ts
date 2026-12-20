import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * “Seite aus der Tabelle erzeugen” (create page from the table; ADR 0261): first a proposal (title, free address, pages
 * that already show the table), then creating with a build form — in one transaction, with layouts
 * for all three breakpoints, without a timestamp in the address and without silently taking a different address
 * when the chosen one is taken.
 */

const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const schemaMock = vi.fn();
vi.mock('../services/records/record-store.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/record-store.js')>()),
  loadCollectionSchema: schemaMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});
const auth = { Authorization: `Bearer ${token}` };
const url = '/api/admin/apps/7/collections/ip_adressen/crud-page';

interface Bestand {
  slugs: string[];
  existing?: Array<{ id: number; slug: string; title: string | null }>;
  /** The unique index trips when the page is inserted (concurrent creation). */
  raceOnInsert?: boolean;
}

const calls: Array<{ sql: string; params: unknown[] }> = [];

function useBestand(b: Bestand) {
  let elementId = 900;
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT slug FROM app.application_page'))
      return { rows: b.slugs.map((slug) => ({ slug })) };
    if (sql.includes('SELECT DISTINCT p.id')) return { rows: b.existing ?? [] };
    if (sql.includes('INSERT INTO app.application_page (')) {
      if (b.raceOnInsert) throw Object.assign(new Error('duplicate key'), { code: '23505' });
      return { rows: [{ id: 500 }] };
    }
    if (sql.includes('INSERT INTO app.application_page_element'))
      return { rows: [{ id: ++elementId }] };
    return { rows: [], rowCount: 0 };
  });
  connectMock.mockResolvedValue({ query, release: vi.fn() });
}

const sqlOf = (pattern: string) => calls.filter((c) => c.sql.includes(pattern));

beforeEach(() => {
  calls.length = 0;
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  connectMock.mockReset();
  schemaMock.mockReset().mockResolvedValue({
    fields: [
      { name: 'ip', type: 'text', required: true },
      { name: 'host', type: 'text' },
    ],
    keyField: 'ip',
  });
});

describe('GET …/crud-page — der Vorschlag vor dem Erzeugen', () => {
  it('schlägt Titel und die erste freie Adresse vor und nennt vorhandene Listen', async () => {
    useBestand({
      slugs: ['ip-adressen'],
      existing: [{ id: 3, slug: 'ip_adressen-crud-1791899656447', title: 'Ip_adressen' }],
    });
    const res = await request(app).get(url).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      title: 'Ip adressen',
      slug: 'ip-adressen-2',
      existing: [{ id: 3, slug: 'ip_adressen-crud-1791899656447', title: 'Ip_adressen' }],
    });
    // The search is for what the page shows — not for a marker that older pages
    // do not carry.
    expect(sqlOf('SELECT DISTINCT p.id')[0]!.params).toEqual([7, 'ip_adressen']);
  });

  it('ohne Datenmodell: 404', async () => {
    useBestand({ slugs: [] });
    schemaMock.mockResolvedValue(null);
    const res = await request(app).get(url).set(auth);
    expect(res.status).toBe(404);
  });
});

describe('POST …/crud-page — Erzeugen mit Bauform', () => {
  it('legt Seite, Element und drei Layouts in einer Transaktion an', async () => {
    useBestand({ slugs: [] });
    const res = await request(app).post(url).set(auth).send({});
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: 500, slug: 'ip-adressen', form: 'list' });

    expect(calls[calls.length - 1]?.sql).toBe('COMMIT');
    const page = sqlOf('INSERT INTO app.application_page (')[0]!;
    // To the end of the menu, not before it.
    expect(page.sql).toContain('MAX(sort_order)');
    expect(JSON.parse(page.params[2] as string)).toEqual({
      title: 'Ip adressen',
      pageType: 'standard',
    });
    expect(sqlOf('INSERT INTO app.application_page_element')).toHaveLength(1);
    // No action anymore: the table creates, edits and deletes through standard actions.
    expect(sqlOf('application_action')).toHaveLength(0);

    const layouts = sqlOf('INSERT INTO app.application_page_layout');
    expect(layouts.map((l) => l.params[3])).toEqual(['default', 'tablet', 'mobile']);
    const def = JSON.parse(layouts[0]!.params[2] as string) as Record<string, unknown>;
    expect(def).toMatchObject({ version: 3, gridCols: 12, fit: 'viewport' });
    expect(def['items']).toEqual([{ elementId: 901, x: 0, y: 0, w: 12, h: 8, fillY: true }]);
  });

  it('master-detail: zwei Elemente, das Formular verweist auf die Liste', async () => {
    useBestand({ slugs: [] });
    const res = await request(app)
      .post(url)
      .set(auth)
      .send({ form: 'master-detail', title: 'IP-Adressen', slug: 'ips', showInMenu: false });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: 500, slug: 'ips', form: 'master-detail' });
    const page = sqlOf('INSERT INTO app.application_page (')[0]!;
    expect(page.params[1]).toBe('ips');
    expect(JSON.parse(page.params[2] as string)).toMatchObject({
      title: 'IP-Adressen',
      showInMenu: false,
    });
    const elements = sqlOf('INSERT INTO app.application_page_element');
    expect(elements.map((e) => e.params[2])).toEqual(['table', 'record-form']);
  });

  it('eine gewählte, vergebene Adresse ist ein 409 — keine stille andere', async () => {
    useBestand({ slugs: ['ips'] });
    const res = await request(app).post(url).set(auth).send({ slug: 'ips' });
    expect(res.status).toBe(409);
    expect(sqlOf('INSERT INTO app.application_page (')).toHaveLength(0);
    expect(calls[calls.length - 1]?.sql).toBe('ROLLBACK');
  });

  it('gleichzeitige Anlage derselben Adresse: der Unique-Index antwortet mit 409', async () => {
    useBestand({ slugs: [], raceOnInsert: true });
    const res = await request(app).post(url).set(auth).send({});
    expect(res.status).toBe(409);
    expect(calls[calls.length - 1]?.sql).toBe('ROLLBACK');
  });

  it.each([
    [{ form: 'karten' }],
    [{ slug: 'Mit Leerzeichen' }],
    [{ title: '   ' }],
    [{ unbekannt: true }],
  ])('weist eine ungültige Anfrage ab (%j)', async (body) => {
    const res = await request(app).post(url).set(auth).send(body);
    expect(res.status).toBe(400);
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('protokolliert die Anlage mit Bauform', async () => {
    useBestand({ slugs: [] });
    await request(app).post(url).set(auth).send({ form: 'dialog' });
    const audit = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO app.audit_log')
    );
    expect(JSON.stringify(audit)).toContain('"form\\":\\"dialog\\"');
  });
});
