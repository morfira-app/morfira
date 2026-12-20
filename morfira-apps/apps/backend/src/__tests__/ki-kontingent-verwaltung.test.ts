import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guard for ADR 0181: the **administration** of the AI quota and its **default on introduction**.
 *
 *  - The rule and time zone routes are admin-only — a viewer does not get as far as the database.
 *  - A reference that could never take effect (unknown kind, `unbekannt`, missing app) is rejected
 *    instead of being stored as sham protection.
 *  - Every change appears **once** in the audit log — targeted with before/after, without an
 *    additional row in the general admin trail (ADR 0174).
 *  - The time zone accepts only named zones that PostgreSQL also knows.
 *  - Migration 154 creates exactly one instance rule that never blocks (decision E5).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'verwalterin' : 'nutzerin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });
const admin = `Bearer ${token(true)}`;

const REGEL = {
  id: 4,
  scope: 'function',
  scope_ref: 'builder',
  limit_tokens: '500000',
  limit_cost: null,
  currency: null,
  warn_percent: 80,
  enforce: false,
  active: true,
  note: null,
};
let apps = [5];
let pgKenntZone = true;

beforeEach(() => {
  apps = [5];
  pgKenntZone = true;
  queryMock.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT INTO app.ai_budget')) {
      return Promise.resolve({
        rows: [{ ...REGEL, scope: params[0], scope_ref: params[1] }],
        rowCount: 1,
      });
    }
    if (sql.includes('SELECT 1 FROM app.application WHERE id')) {
      return Promise.resolve({ rows: [], rowCount: apps.includes(params[0] as number) ? 1 : 0 });
    }
    if (/UPDATE app\.ai_budget|DELETE FROM app\.ai_budget|FROM app\.ai_budget WHERE id/.test(sql)) {
      return Promise.resolve({ rows: [REGEL], rowCount: 1 });
    }
    if (sql.includes('now() AT TIME ZONE $1') && !sql.includes('ai_budget')) {
      return pgKenntZone
        ? Promise.resolve({ rows: [{}], rowCount: 1 })
        : Promise.reject(new Error('time zone "x" not recognized'));
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const auditZeilen = () =>
  queryMock.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO app.audit_log'));
const budgetAbfragen = () =>
  queryMock.mock.calls.filter(([sql]) => String(sql).includes('ai_budget'));

describe('Nur globale Admins', () => {
  const AUFRUFE: Array<[string, () => request.Test]> = [
    ['GET Regeln', () => request(app).get('/api/admin/operations/ai-budgets')],
    [
      'POST Regel',
      () =>
        request(app)
          .post('/api/admin/operations/ai-budgets')
          .send({ scope: 'instance', limitTokens: 10 }),
    ],
    [
      'PUT Regel',
      () => request(app).put('/api/admin/operations/ai-budgets/4').send({ limitTokens: 10 }),
    ],
    ['DELETE Regel', () => request(app).delete('/api/admin/operations/ai-budgets/4')],
    [
      'PUT Zeitzone',
      () => request(app).put('/api/admin/operations/ai-usage/timezone').send({ timezone: 'UTC' }),
    ],
  ];
  for (const [name, aufruf] of AUFRUFE) {
    it(`${name}: 401 ohne, 403 mit Nutzer-Token — und keine Abfrage der Regeln`, async () => {
      expect((await aufruf()).status).toBe(401);
      expect((await aufruf().set('Authorization', `Bearer ${token(false)}`)).status).toBe(403);
      expect(budgetAbfragen()).toHaveLength(0);
    });
  }
});

describe('Regeln anlegen: nur Bezüge, die greifen können', () => {
  const anlegen = (body: Record<string, unknown>) =>
    request(app).post('/api/admin/operations/ai-budgets').set('Authorization', admin).send(body);

  it('eine Funktionsregel für den Bau-Agenten, die nur warnt (Empfehlung E3), lässt sich anlegen', async () => {
    const res = await anlegen({
      scope: 'function',
      scopeRef: 'builder',
      limitTokens: 500_000,
      enforce: false,
    });
    expect(res.status).toBe(201);
    const insert = queryMock.mock.calls.find(([s]) =>
      String(s).includes('INSERT INTO app.ai_budget')
    );
    expect(insert?.[1]).toEqual([
      'function',
      'builder',
      false, // not per cost bearer (ADR 0183)
      500_000,
      null,
      null,
      80,
      false,
      true,
      null,
      'verwalterin',
    ]);
  });

  it('eine App-Kennung wird normalisiert gespeichert (`007` → `7`)', async () => {
    apps = [7];
    const res = await anlegen({ scope: 'app', scopeRef: '007', limitTokens: 1000 });
    expect(res.status).toBe(201);
    const insert = queryMock.mock.calls.find(([s]) =>
      String(s).includes('INSERT INTO app.ai_budget')
    );
    expect((insert?.[1] as unknown[])[1]).toBe('7');
  });

  it.each([
    ['eine Instanz-Regel mit Bezug', { scope: 'instance', scopeRef: 'x', limitTokens: 1 }, 400],
    ['eine Nutzer-Regel ohne Bezug', { scope: 'user', limitTokens: 1 }, 400],
    ['eine unbekannte Art', { scope: 'function', scopeRef: 'gibtsnicht', limitTokens: 1 }, 400],
    ['der Träger `unbekannt`', { scope: 'user', scopeRef: 'unbekannt', limitTokens: 1 }, 400],
    ['eine fehlende App', { scope: 'app', scopeRef: '99', limitTokens: 1 }, 404],
    ['Kosten ohne Währung', { scope: 'instance', limitTokens: 1, limitCost: 5 }, 400],
    ['Grenze 0', { scope: 'instance', limitTokens: 0 }, 400],
  ])('lehnt ab: %s', async (_name, body, status) => {
    const res = await anlegen(body);
    expect(res.status).toBe(status);
    expect(
      queryMock.mock.calls.some(([s]) => String(s).includes('INSERT INTO app.ai_budget'))
    ).toBe(false);
  });

  it('ein zweiter Bereich gleicher Art ist ein Konflikt (409), kein Serverfehler', async () => {
    queryMock.mockImplementation((sql: string) =>
      String(sql).includes('INSERT INTO app.ai_budget')
        ? Promise.reject(Object.assign(new Error('duplicate key'), { code: '23505' }))
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
    const res = await anlegen({ scope: 'instance', limitTokens: 1000 });
    expect(res.status).toBe(409);
  });
});

describe('Audit: jede Änderung einmal, mit Inhalt', () => {
  it('anlegen, ändern, löschen — je genau ein gezielter Eintrag, keine zusätzliche Spur-Zeile', async () => {
    await request(app)
      .post('/api/admin/operations/ai-budgets')
      .set('Authorization', admin)
      .send({ scope: 'function', scopeRef: 'builder', limitTokens: 500_000 });
    await request(app)
      .put('/api/admin/operations/ai-budgets/4')
      .set('Authorization', admin)
      .send({ limitTokens: 600_000, enforce: true });
    await request(app).delete('/api/admin/operations/ai-budgets/4').set('Authorization', admin);
    const eintraege = auditZeilen().map(([, p]) => p as unknown[]);
    expect(eintraege.map((p) => [p[2], p[3]])).toEqual([
      ['create', 'ai_budget'],
      ['update', 'ai_budget'],
      ['delete', 'ai_budget'],
    ]);
    // Before/after on change.
    expect(eintraege[1]?.[5]).toContain('"limit_tokens":"500000"');
    expect(eintraege[1]?.[6]).toBeTruthy();
  });

  it('eine geänderte Regel meldet ihren Alarm wieder: der Entprell-Zustand wird zurückgesetzt', async () => {
    await request(app)
      .put('/api/admin/operations/ai-budgets/4')
      .set('Authorization', admin)
      .send({ limitTokens: 600_000 });
    const update = queryMock.mock.calls.find(([s]) => String(s).includes('UPDATE app.ai_budget'));
    expect(String(update?.[0])).toContain('last_alert_state = NULL, last_alert_day = NULL');
  });
});

describe('Die Zeitzone des Tages', () => {
  const setzen = (timezone: string) =>
    request(app)
      .put('/api/admin/operations/ai-usage/timezone')
      .set('Authorization', admin)
      .send({ timezone });

  it('speichert den kanonischen Namen einer benannten Zone', async () => {
    const res = await setzen('europe/berlin');
    expect(res.status).toBe(200);
    expect(res.body.data.timezone).toBe('Europe/Berlin');
    const gesetzt = queryMock.mock.calls.find(([s]) =>
      String(s).includes('INSERT INTO app.instance_setting')
    );
    expect(gesetzt?.[1]).toEqual(['ai.usage.timezone', 'Europe/Berlin', 'verwalterin']);
    expect(auditZeilen()).toHaveLength(1);
  });

  it.each(['+03:00', 'Mars/Olympus_Mons', '', 'Europe/Berlin; DROP TABLE x'])(
    'lehnt ab: %j',
    async (zone) => {
      const res = await setzen(zone);
      expect(res.status).toBe(400);
      expect(
        queryMock.mock.calls.some(([s]) => String(s).includes('INSERT INTO app.instance_setting'))
      ).toBe(false);
    }
  );

  it('lehnt eine Zone ab, die Node kennt, PostgreSQL aber nicht', async () => {
    pgKenntZone = false;
    expect((await setzen('Europe/Berlin')).status).toBe(400);
  });
});

describe('Migration 154: Vorgabe bei Einführung (E5)', () => {
  const sql = readFileSync(
    resolve(import.meta.dirname, '../../../../db/migrations/154_ki_kontingent.sql'),
    'utf8'
  ).replace(/--.*$/gm, '');

  it('legt genau eine Regel an: die Instanz, nicht erzwingend, großzügig', () => {
    const inserts = sql.match(/INSERT INTO app\.ai_budget/g) ?? [];
    expect(inserts).toHaveLength(1);
    expect(sql).toMatch(/SELECT 'instance', NULL, 10000000, 80, false, true,/);
  });

  it('legt sie nur an, wenn es noch keine Instanz-Regel gibt (wiederholbar, überschreibt nichts)', () => {
    expect(sql).toMatch(
      /WHERE NOT EXISTS \(SELECT 1 FROM app\.ai_budget WHERE scope = 'instance'\)/
    );
  });

  it('eine Regel je Bereich; Kosten nur mit Währung', () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_budget_scope/);
    expect(sql).toMatch(/\(limit_cost IS NULL\) = \(currency IS NULL\)/);
  });
});
