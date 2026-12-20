import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * Managing roles (ADR 0329, E8b): `/api/apps/:appId/rollen` is open to the **app manager**,
 * not only to the instance admin — and never to a PIN session on a shared device (ADR 0328), even
 * if the person is a manager there. The service is replaced; what is checked is the barrier and the
 * audit, the logic itself is checked by `fachrollen-pg.test.ts` against a real database.
 */
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => queryMock(...a), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const dienst = {
  listeFachrollen: vi.fn(),
  personenMitRollen: vi.fn(),
  legeFachrolleAn: vi.fn(),
  aendereFachrolle: vi.fn(),
  loescheFachrolle: vi.fn(),
  setzeRollenDerPerson: vi.fn(),
};
vi.mock('../services/fachrollen.js', async (orig) => ({
  ...(await orig<object>()),
  ...Object.fromEntries(
    Object.entries(dienst).map(([k, fn]) => [k, (...a: unknown[]) => fn(...a)])
  ),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const DACH = 447;
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const token = (username: string, extra: Record<string, unknown> = {}) =>
  `Bearer ${signToken({ ...base, username, roles: [], isAdmin: false, ...extra } as never)}`;

/** Level per person in `/dach`, as `requireRole` reads it from the view. */
const STUFE: Record<string, 'viewer' | 'editor' | 'admin'> = { meister: 'admin', buero: 'editor' };

const audits = () =>
  queryMock.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO app.audit_log'));

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string, values?: unknown[]) => {
    if (ROLLEN_ABFRAGE.test(sql)) {
      const role = STUFE[String(values?.[1])];
      return role ? alsMitglied(role) : Promise.resolve({ rows: [{ total: '2', role: null }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  for (const fn of Object.values(dienst)) fn.mockReset();
  dienst.listeFachrollen.mockResolvedValue([]);
  dienst.personenMitRollen.mockResolvedValue([]);
});

describe('Fachrollen-Verwaltung: wer darf?', () => {
  it('der App-Verwalter (Stufe admin) liest und setzt die Rollen seiner App', async () => {
    const liste = await request(app)
      .get(`/api/apps/${DACH}/rollen`)
      .set('Authorization', token('meister'));
    expect(liste.status).toBe(200);
    expect(liste.body.data).toEqual({
      rollen: [],
      personen: [],
      seiten: [],
      elemente: [],
      zeilen: [],
      hinweise: [],
    });

    dienst.setzeRollenDerPerson.mockResolvedValue({ vorher: ['editor'], nachher: ['geselle'] });
    const res = await request(app)
      .put(`/api/apps/${DACH}/rollen/personen/geselle`)
      .set('Authorization', token('meister'))
      .send({ rollen: ['geselle'] });
    expect(res.status).toBe(200);
    expect(dienst.setzeRollenDerPerson).toHaveBeenCalledWith(
      DACH,
      'geselle',
      ['geselle'],
      expect.objectContaining({ username: 'meister' })
    );
    const [, werte] = audits().at(-1)!;
    expect(werte).toEqual(
      expect.arrayContaining(['meister', 'grant_role', 'application_user_role', 'geselle'])
    );
  });

  it('der App-Verwalter setzt das Seitenrecht einer Seite (ADR 0333), ein Bearbeiter nicht', async () => {
    queryMock.mockImplementation((sql: string, values?: unknown[]) => {
      if (ROLLEN_ABFRAGE.test(sql)) {
        const role = STUFE[String(values?.[1])];
        return role ? alsMitglied(role) : Promise.resolve({ rows: [{ total: '2', role: null }] });
      }
      if (/SELECT slug, meta FROM app\.application_page WHERE id/.test(sql)) {
        return Promise.resolve({ rows: [{ slug: 'rechnungen', meta: {} }] });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    dienst.listeFachrollen.mockResolvedValue([{ name: 'buero' }]);
    const res = await request(app)
      .put(`/api/apps/${DACH}/rollen/seiten/12`)
      .set('Authorization', token('meister'))
      .send({ roles: ['buero'] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ pageId: 12, roles: ['buero'] });
    const [, werte] = audits().at(-1)!;
    expect(werte).toEqual(expect.arrayContaining(['meister', 'update', 'application_page']));

    const verboten = await request(app)
      .put(`/api/apps/${DACH}/rollen/seiten/12`)
      .set('Authorization', token('buero'))
      .send({ roles: [] });
    expect(verboten.status).toBe(403);
  });

  it('der Instanz-Admin ohne Rolle in der App darf es auch', async () => {
    const res = await request(app)
      .get(`/api/apps/${DACH}/rollen`)
      .set('Authorization', token('admin', { isAdmin: true, roles: ['admin'] }));
    expect(res.status).toBe(200);
  });

  it('ein Bearbeiter nicht, und ohne Anmeldung niemand', async () => {
    const editor = await request(app)
      .get(`/api/apps/${DACH}/rollen`)
      .set('Authorization', token('buero'));
    expect(editor.status).toBe(403);
    const anonym = await request(app).get(`/api/apps/${DACH}/rollen`);
    expect(anonym.status).toBe(401);
    expect(dienst.listeFachrollen).not.toHaveBeenCalled();
  });

  it('nie am geteilten Gerät — auch nicht der Verwalter mit seiner PIN', async () => {
    const res = await request(app)
      .put(`/api/apps/${DACH}/rollen/personen/geselle`)
      .set('Authorization', token('meister', { dev: { id: 40, login: 'tablet' } }))
      .send({ rollen: ['admin'] });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('DEVICE_SESSION');
    expect(dienst.setzeRollenDerPerson).not.toHaveBeenCalled();
  });
});

describe('Fachrollen-Verwaltung: Eingaben', () => {
  it('eine eigene Fachrolle darf nicht wie eine Grundrolle heißen', async () => {
    const res = await request(app)
      .post(`/api/apps/${DACH}/rollen`)
      .set('Authorization', token('meister'))
      .send({ name: 'admin', level: 'viewer' });
    expect(res.status).toBe(400);
    expect(dienst.legeFachrolleAn).not.toHaveBeenCalled();
  });

  it('Anlegen und Löschen stehen im Audit-Log der App', async () => {
    dienst.legeFachrolleAn.mockResolvedValue({
      id: 9,
      name: 'geselle',
      label: 'Geselle',
      level: 'editor',
      builtin: false,
      members: [],
    });
    const neu = await request(app)
      .post(`/api/apps/${DACH}/rollen`)
      .set('Authorization', token('meister'))
      .send({ name: 'geselle', label: 'Geselle', level: 'editor' });
    expect(neu.status).toBe(201);
    expect(audits().at(-1)![1]).toEqual(
      expect.arrayContaining([DACH, 'meister', 'create', 'app_role', 'geselle'])
    );

    dienst.loescheFachrolle.mockResolvedValue({
      id: 9,
      name: 'geselle',
      level: 'editor',
      members: ['jan'],
    });
    const weg = await request(app)
      .delete(`/api/apps/${DACH}/rollen/9`)
      .set('Authorization', token('meister'));
    expect(weg.status).toBe(200);
    expect(dienst.loescheFachrolle).toHaveBeenCalledWith(DACH, 9);
    expect(audits().at(-1)![1]).toEqual(expect.arrayContaining(['delete', 'app_role']));
  });
});
