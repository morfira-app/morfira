import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { verwendungsMuster } = await import('../services/http-connectors/verwendung.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

const calls = () => poolQuery.mock.calls.map((c) => [String(c[0]), c[1] as unknown[]] as const);
const deletes = () =>
  calls().filter(([sql]) => /DELETE FROM app\.application_http_connector\b/.test(sql));
const softDeletes = () =>
  calls().filter(([sql]) => /UPDATE app\.application_http_connector SET is_active/.test(sql));

/** Elements that name the identifier — empty means “unused”. */
let elemente: Array<{ name: string; seite: string; app: string }>;

beforeEach(() => {
  elemente = [];
  poolQuery.mockReset();
  poolQuery.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/SELECT app_id, name, config FROM app\.application_http_connector/.test(sql))
      return Promise.resolve({
        rows: params[0] === 235 ? [{ app_id: 203, name: 'Google Books', config: {} }] : [],
      });
    if (/FROM app\.application_page_element e/.test(sql))
      return Promise.resolve({ rows: elemente, rowCount: elemente.length });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const loesche = (id: number) =>
  request(app).delete(`/api/admin/http-connectors/${id}`).set('Authorization', `Bearer ${token}`);

/**
 * ADR 0354 — “Löschen” (delete) on the REST API “Google Books” (#235) visibly did nothing: the route only set
 * `is_active = false`, and the entry was already inactive (three clicks, three audit rows, no
 * difference). Now it really deletes — and refuses as long as something names the identifier.
 */
describe('REST-API löschen', () => {
  it('löscht eine unbenutzte REST-API wirklich und protokolliert ihren Stand', async () => {
    const res = await loesche(235);
    expect(res.status).toBe(200);
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0]![1]).toEqual([235]);
    expect(softDeletes()).toHaveLength(0);
    const auditZeile = calls().find(([sql]) => /INSERT INTO app\.audit_log/.test(sql))!;
    expect(JSON.stringify(auditZeile[1])).toContain('Google Books');
  });

  it('lehnt ab, solange sie verwendet wird, und nennt die Fundorte', async () => {
    elemente = [{ name: 'buecher', seite: 'Suche', app: 'Listen' }];
    const res = await loesche(235);
    expect(res.status).toBe(409);
    expect(res.body.details.usages).toEqual([
      { art: 'element', name: 'buecher', seite: 'Suche', app: 'Listen' },
    ]);
    expect(deletes()).toHaveLength(0);
  });

  it('meldet 404 für eine Kennung, die es nicht gibt', async () => {
    expect((await loesche(999)).status).toBe(404);
    expect(deletes()).toHaveLength(0);
  });

  it('sucht nur lebende Objekte, über alle Apps', async () => {
    await loesche(235);
    const element = calls().find(([sql]) => /FROM app\.application_page_element e/.test(sql))!;
    expect(element[0]).toContain('e.is_active = true');
    expect(element[0]).not.toMatch(/e\.app_id = \$/);
  });
});

describe('verwendungsMuster', () => {
  it('trifft beide Felder in beiden Schreibweisen, aber keine längere Kennung', () => {
    const muster = verwendungsMuster(23).map(
      (m) => new RegExp(`^${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 's')
    );
    const trifft = (text: string) => muster.some((m) => m.test(text));
    expect(trifft('{"type": "api", "httpConnectorId": 23}')).toBe(true);
    expect(trifft('{"httpConnectorId":23,"endpoint":"/x"}')).toBe(true);
    expect(trifft('{"imageConnectorId": 23, "x": 1}')).toBe(true);
    expect(trifft('{"httpConnectorId": 235}')).toBe(false);
    expect(trifft('{"connectionId": 23}')).toBe(false);
  });
});
