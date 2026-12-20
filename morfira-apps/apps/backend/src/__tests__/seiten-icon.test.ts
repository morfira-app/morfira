import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { AppBundle } from '@morfira/zod-schemas';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { pruefeSeitenIcon, ohneUnbekannteSeitenIcons } = await import('../services/seiten-icon.js');
const { planImportDeactivations } = await import('../services/import-vertrauen.js');

/**
 * ADR 0496 (follow-up App appearance C5): an unknown icon name shows nothing in the menu. The assistant
 * already checked it; administration (`PATCH …/pages/:id/meta`, creating) and the import accepted it silently.
 */

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'pruefer',
  displayName: 'Prüfer',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
} as never);

let gespeichertesMeta: Record<string, unknown> = {};
beforeEach(() => {
  gespeichertesMeta = {};
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (s.includes('SELECT meta FROM app.application_page')) {
      return { rows: [{ meta: gespeichertesMeta }], rowCount: 1 };
    }
    if (s.includes('SELECT app_id FROM app.application_page')) {
      return { rows: [{ app_id: 4 }], rowCount: 1 };
    }
    if (s.includes('RETURNING')) return { rows: [{ id: 9 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

const updates = () =>
  queryMock.mock.calls.filter(([sql]) => /UPDATE app\.application_page SET/.test(String(sql)));

describe('pruefeSeitenIcon', () => {
  it('lehnt einen neuen unbekannten Namen ab und schlägt bekannte vor', () => {
    expect(() => pruefeSeitenIcon({ icon: 'boxicons:bx-hause' })).toThrow(/Unknown icon/);
    expect(() => pruefeSeitenIcon({ icon: 'home' })).toThrow(/boxicons:bx-home/);
  });

  it('lässt bekannte, leere und unverändert gespeicherte Namen durch', () => {
    expect(() => pruefeSeitenIcon({ icon: 'boxicons:bx-home' })).not.toThrow();
    expect(() => pruefeSeitenIcon({ icon: '' })).not.toThrow();
    expect(() => pruefeSeitenIcon({ title: 'ohne' })).not.toThrow();
    // Otherwise an old page with a wrong name could no longer be saved at all.
    expect(() =>
      pruefeSeitenIcon({ icon: 'boxicons:bx-alt' }, { icon: 'boxicons:bx-alt' })
    ).not.toThrow();
  });
});

describe('Verwaltung: PATCH /api/admin/pages/:id/meta und Anlegen', () => {
  it('PATCH mit unbekanntem Icon → 400, nichts gespeichert', async () => {
    const res = await request(app)
      .patch('/api/admin/pages/9/meta')
      .set('Authorization', `Bearer ${token}`)
      .send({ meta: { title: 'Kunden', icon: 'boxicons:bx-kunde' } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(updates()).toHaveLength(0);
  });

  it('PATCH mit bekanntem Icon → gespeichert', async () => {
    const res = await request(app)
      .patch('/api/admin/pages/9/meta')
      .set('Authorization', `Bearer ${token}`)
      .send({ meta: { title: 'Kunden', icon: 'boxicons:bx-user' } });
    expect(res.status).toBe(200);
    expect(updates()).toHaveLength(1);
  });

  it('PATCH mit dem schon gespeicherten (alten) Namen → gespeichert', async () => {
    gespeichertesMeta = { title: 'Kunden', icon: 'boxicons:bx-alt' };
    const res = await request(app)
      .patch('/api/admin/pages/9/meta')
      .set('Authorization', `Bearer ${token}`)
      .send({ meta: { title: 'Kundinnen', icon: 'boxicons:bx-alt' } });
    expect(res.status).toBe(200);
  });

  it('Anlegen mit unbekanntem Icon → 400', async () => {
    const res = await request(app)
      .post('/api/admin/apps/4/pages')
      .set('Authorization', `Bearer ${token}`)
      .send({ slug: 'kunden', meta: { title: 'Kunden', icon: 'boxicons:nix' } });
    expect(res.status).toBe(400);
    expect(
      queryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO app.application_page'))
    ).toBe(false);
  });
});

describe('Import: gemeldet und ohne Icon angelegt', () => {
  const buendel = {
    morfiraExport: 1,
    application: { slug: 'x', name: 'X' },
    pages: [
      { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' }, elements: [] },
      { slug: 'kunden', meta: { title: 'Kunden', icon: 'boxicons:bx-kunde' }, elements: [] },
    ],
  } as unknown as AppBundle;

  it('planImportDeactivations nennt die Seite (Art page_icon)', () => {
    expect(planImportDeactivations(buendel, 'file', new Set())).toEqual([
      { kind: 'page_icon', name: 'kunden', reasons: ['unknown_icon'], icon: 'boxicons:bx-kunde' },
    ]);
  });

  it('ohneUnbekannteSeitenIcons entfernt nur das unbekannte Icon', () => {
    const out = ohneUnbekannteSeitenIcons(buendel);
    expect(out.pages.map((p) => p.meta)).toEqual([
      { title: 'Start', icon: 'boxicons:bx-home' },
      { title: 'Kunden' },
    ]);
    // Without a finding the bundle stays the same object.
    const sauber = { ...buendel, pages: [buendel.pages[0]!] } as AppBundle;
    expect(ohneUnbekannteSeitenIcons(sauber)).toBe(sauber);
  });
});
