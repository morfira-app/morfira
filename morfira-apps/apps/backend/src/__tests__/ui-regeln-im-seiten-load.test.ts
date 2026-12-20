import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { alsMitglied } from './helpers/rolle.js';

/**
 * The UI rules travel with the page load (ADR 0178).
 *
 * The viewer fetched them via `/api/admin/pages/:id/ui-rules` — an admin route. Every other user
 * got 403, anonymous on a public page 401, and the rules silently dropped out: whoever
 * built the page saw them work, whoever used it did not. What is checked is the page load's response,
 * as a viewer and anonymously public.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/feature-flags.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertFeatureEnabled: vi.fn().mockResolvedValue(undefined),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const betrachter = signToken({
  userId: 2,
  username: 'betrachter',
  displayName: 'Testperson',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

const REGEL = {
  name: 'Details nur bei Auswahl',
  trigger: { type: 'value_change', sourceRef: 'auswahl' },
  conditions: [{ sourceRef: 'auswahl', operator: 'empty', value: null }],
  conditionLogic: 'AND',
  actions: [{ type: 'hide', targetRef: 'details' }],
};

/** The stored rows: a valid rule with extras, a broken one, one without conditions. */
const REGEL_ZEILEN = [
  { rule: { ...REGEL, notiz: 'intern: Freigabe über Ticket 4711' } },
  { rule: { name: 'kaputt', trigger: 'value_change' } },
  { rule: { name: 'ohne Bedingungen', trigger: { type: 'page_load' }, actions: [] } },
];

let regelAbfrage: { sql: string; params: unknown[] } | undefined;

function db() {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql)) {
      return alsMitglied();
    }
    if (
      /FROM app\.application\s+WHERE id = \$1 AND is_active = true AND is_public = true/.test(sql)
    ) {
      return Promise.resolve({ rows: [{ id: 3, slug: 'offen', name: 'Offen', meta: {} }] });
    }
    if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(sql)) {
      return Promise.resolve({ rows: [{ id: 70, app_id: 3, slug: 'start', meta: {} }] });
    }
    if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(sql)) {
      return Promise.resolve({ rows: [{ id: 3, name: 'Offen' }] });
    }
    if (/application_page_ui_rule/.test(sql)) {
      regelAbfrage = { sql, params };
      return Promise.resolve({ rows: structuredClone(REGEL_ZEILEN) });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  regelAbfrage = undefined;
  queryMock.mockReset();
  db();
});

describe.each([
  [
    'als Betrachter',
    () => request(app).get('/api/apps/3/pages/start').set('Authorization', `Bearer ${betrachter}`),
  ],
  ['öffentlich, anonym', () => request(app).get('/api/public/apps/3/pages/start')],
])('Seiten-Load %s: die UI-Regeln kommen mit', (_name, laden) => {
  it('die aktiven Regeln der Seite stehen in der Antwort — in gespeicherter Reihenfolge', async () => {
    const res = await laden();
    expect(res.status).toBe(200);
    const regeln = res.body.data.uiRules as unknown[];
    expect(regeln).toEqual([
      REGEL,
      { name: 'ohne Bedingungen', trigger: { type: 'page_load' }, conditions: [], actions: [] },
    ]);
    expect(regelAbfrage?.sql).toMatch(/page_id = \$1 AND is_active = true ORDER BY sort_order/);
    expect(regelAbfrage?.params).toEqual([70]);
  });

  it('nur, was die Engine liest — freies Beiwerk der JSONB-Spalte bleibt am Server', async () => {
    const res = await laden();
    expect(JSON.stringify(res.body.data.uiRules)).not.toContain('Ticket 4711');
  });
});

describe('der Regel-Editor bleibt auf der Admin-Route', () => {
  it('ein Betrachter bekommt die gespeicherten Zeilen dort weiter nicht', async () => {
    const res = await request(app)
      .get('/api/admin/pages/70/ui-rules')
      .set('Authorization', `Bearer ${betrachter}`);
    expect(res.status).toBe(403);
  });
});
