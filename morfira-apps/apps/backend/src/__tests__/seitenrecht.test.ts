import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Page permission (ADR 0330): the rule itself — inheritance to subpages, managers see everything,
 * menu without orphaned subpages, start page per role — and `/nav` as its first consumer.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const {
  seitenRollen,
  wirksameRollen,
  gesperrtFuer,
  menueFuer,
  sichtbareSeiten,
  startseiteFuer,
  istSichtbar,
  pruefeSeite,
} = await import('../services/seitenrecht/sichtbar.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

/** The roofer demo in miniature: invoices only for office and master, master data with a subpage. */
const SEITEN = [
  { id: 1, parentId: null, roles: null }, // construction site — all
  { id: 2, parentId: null, roles: ['meister', 'buero'] }, // Rechnungen
  { id: 3, parentId: null, roles: ['meister', 'buero'] }, // Stammdaten (Gruppe)
  { id: 4, parentId: 3, roles: null }, // Material — erbt von Stammdaten
  { id: 5, parentId: 3, roles: ['geselle', 'meister'] }, // Fahrzeuge — eigene Angabe
];

describe('seitenRollen', () => {
  it('liest nur eine nicht leere Liste von Namen als Angabe', () => {
    expect(seitenRollen({ roles: ['meister'] })).toEqual(['meister']);
    expect(seitenRollen({ roles: [] })).toBeNull();
    expect(seitenRollen({ roles: 'meister' })).toBeNull();
    expect(seitenRollen({ roles: ['', 3, 'buero'] })).toEqual(['buero']);
    expect(seitenRollen({})).toBeNull();
    expect(seitenRollen(null)).toBeNull();
  });
});

describe('wirksameRollen', () => {
  it('eine Unterseite ohne Angabe erbt, eine mit Angabe nicht', () => {
    const w = wirksameRollen(SEITEN);
    expect(w.get(1)).toBeNull();
    expect(w.get(4)).toEqual(['meister', 'buero']);
    expect(w.get(5)).toEqual(['geselle', 'meister']);
  });

  it('erbt über mehrere Ebenen und endet an einem Zyklus', () => {
    const w = wirksameRollen([
      { id: 1, parentId: null, roles: ['meister'] },
      { id: 2, parentId: 1, roles: null },
      { id: 3, parentId: 2, roles: null },
      { id: 8, parentId: 9, roles: null },
      { id: 9, parentId: 8, roles: null },
    ]);
    expect(w.get(3)).toEqual(['meister']);
    expect(w.get(8)).toBeNull();
  });
});

describe('gesperrtFuer', () => {
  it('der Geselle sieht Baustelle und Fahrzeuge, nicht Rechnungen und Stammdaten', () => {
    expect([...gesperrtFuer(SEITEN, ['geselle'])].sort()).toEqual([2, 3, 4]);
  });

  it('das Büro sieht alles außer den Fahrzeugen', () => {
    expect([...gesperrtFuer(SEITEN, ['buero'])]).toEqual([5]);
  });

  it('mehrere Fachrollen addieren sich', () => {
    expect([...gesperrtFuer(SEITEN, ['buero', 'geselle'])]).toEqual([]);
  });

  it('ohne Fachrolle bleiben nur die Seiten ohne Angabe (der öffentliche Fall)', () => {
    expect([...gesperrtFuer(SEITEN, [])].sort()).toEqual([2, 3, 4, 5]);
  });
});

describe('menueFuer', () => {
  const MENUE = SEITEN.map((s) => ({ id: s.id, parentId: s.parentId }));

  it('lässt gesperrte Seiten weg und hängt eine Unterseite ohne sichtbare Eltern nach oben', () => {
    expect(menueFuer(MENUE, { gesperrt: new Set([2, 3, 4]) })).toEqual([
      { id: 1, parentId: null },
      { id: 5, parentId: null },
    ]);
  });

  it('rückt unter den nächsten sichtbaren Vorfahren', () => {
    const tief = [
      { id: 1, parentId: null },
      { id: 2, parentId: 1 },
      { id: 3, parentId: 2 },
    ];
    expect(menueFuer(tief, { gesperrt: new Set([2]) })).toEqual([
      { id: 1, parentId: null },
      { id: 3, parentId: 1 },
    ]);
  });

  it('lässt eine Elternseite, die nur nicht im Menü steht, wie bisher stehen', () => {
    expect(menueFuer([{ id: 4, parentId: 3 }], { gesperrt: new Set() })).toEqual([
      { id: 4, parentId: 3 },
    ]);
  });

  it("'alle' lässt das Menü unverändert", () => {
    expect(menueFuer(MENUE, 'alle')).toEqual(MENUE);
  });
});

describe('pruefeSeite', () => {
  it('lehnt eine gesperrte Seite mit 403 PAGE_FORBIDDEN ab, eine fremde lässt sie zur App-Grenze', () => {
    const sicht = { gesperrt: new Set([2]) };
    expect(() => pruefeSeite(sicht, 2)).toThrow(
      expect.objectContaining({ statusCode: 403, code: 'PAGE_FORBIDDEN' })
    );
    // Page 999 does not belong to the app: the join in app-scope.ts decides that (404), not here.
    expect(istSichtbar(sicht, 999)).toBe(true);
  });
});

/** Roles of the person (with level) and pages of the app for the mocked database. */
function db(
  rollen: Array<{ name: string; level: string; start_page?: string | null }>,
  appStart: string | null = null
) {
  queryMock.mockImplementation(async (abfrage: string | { text: string }) => {
    const sql = typeof abfrage === 'string' ? abfrage : (abfrage?.text ?? '');
    if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: 'editor' }] };
    if (sql.includes('r.start_page IS NOT NULL')) {
      return {
        rows: rollen.filter((r) => r.start_page).map((r) => ({ start_page: r.start_page })),
      };
    }
    if (sql.includes('app.app_role_member')) return { rows: rollen };
    if (/SELECT id, parent_id, meta FROM app\.application_page/.test(sql)) {
      return {
        rows: SEITEN.map((s) => ({ id: s.id, parent_id: s.parentId, meta: { roles: s.roles } })),
      };
    }
    if (sql.includes("meta->>'startPage'")) return { rows: [{ start_page: appStart }] };
    if (/SELECT id, slug FROM app\.application_page/.test(sql)) {
      return {
        rows: [
          { id: 1, slug: 'baustelle' },
          { id: 2, slug: 'rechnungen' },
          { id: 5, slug: 'fahrzeuge' },
        ],
      };
    }
    if (/SELECT id, slug, parent_id, meta, sort_order/.test(sql)) {
      return {
        rows: SEITEN.map((s, i) => ({
          id: s.id,
          slug: `s${s.id}`,
          parent_id: s.parentId,
          meta: { title: `Seite ${s.id}`, ...(s.roles ? { roles: s.roles } : {}) },
          sort_order: i,
        })),
      };
    }
    return { rows: [] };
  });
}

beforeEach(() => queryMock.mockReset());

describe('sichtbareSeiten', () => {
  it('globaler Admin: alle, ohne die Datenbank zu fragen', async () => {
    expect(await sichtbareSeiten(1, { isAdmin: true, username: 'admin' })).toBe('alle');
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('App-Verwalter (eine Fachrolle mit Stufe admin): alle', async () => {
    db([{ name: 'meister', level: 'admin' }]);
    expect(await sichtbareSeiten(1, { isAdmin: false, username: 'meister' })).toBe('alle');
  });

  it('sonst die gesperrten Seiten aus den Fachrollen der Person', async () => {
    db([{ name: 'geselle', level: 'editor' }]);
    const sicht = await sichtbareSeiten(1, { isAdmin: false, username: 'geselle' });
    expect(sicht === 'alle' ? 'alle' : [...sicht.gesperrt].sort()).toEqual([2, 3, 4]);
  });
});

describe('startseiteFuer', () => {
  const geselle = { gesperrt: new Set([2, 3, 4]) };

  it('nimmt die Startseite der Fachrolle', async () => {
    db([{ name: 'geselle', level: 'editor', start_page: 'baustelle' }], 'rechnungen');
    expect(await startseiteFuer(1, { username: 'geselle' }, geselle)).toBe('baustelle');
  });

  it('übergeht eine Startseite, die die Person nicht sehen darf oder die es nicht gibt', async () => {
    db([{ name: 'geselle', level: 'editor', start_page: 'rechnungen' }], 'gibtsnicht');
    expect(await startseiteFuer(1, { username: 'geselle' }, geselle)).toBeNull();
  });

  it('fällt auf die Startseite der App zurück, wenn die Person sie sehen darf', async () => {
    db([{ name: 'geselle', level: 'editor' }], 'fahrzeuge');
    expect(await startseiteFuer(1, { username: 'geselle' }, geselle)).toBe('fahrzeuge');
  });

  it('die höchste Stufe gewinnt — die Reihenfolge steht in der Abfrage', async () => {
    db([]);
    await startseiteFuer(1, { username: 'meister' }, 'alle');
    const sql = String(
      queryMock.mock.calls.find((c) => String(c[0]).includes('start_page IS NOT NULL'))?.[0]
    );
    expect(sql.replace(/\s+/g, ' ')).toContain(
      "ORDER BY CASE r.level WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END DESC, r.name"
    );
  });
});

describe('GET /api/apps/:appId/nav', () => {
  const app = createApp();
  const token = signToken({
    userId: 3,
    username: 'geselle',
    displayName: 'Geselle',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  });

  it('zeigt dem Gesellen nur seine Seiten und nennt seine Startseite', async () => {
    db([{ name: 'geselle', level: 'editor', start_page: 'baustelle' }]);
    const res = await request(app).get('/api/apps/1/nav').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(
      res.body.data.map((p: { id: number; parentId: number | null }) => [p.id, p.parentId])
    ).toEqual([
      [1, null],
      [5, null],
    ]);
    expect(res.body.startPage).toBe('baustelle');
    // Editor, not manager: no entry “Rollen & Seitenrechte” (roles and page permissions) (ADR 0333).
    expect(res.body.verwalten).toBe(false);
  });

  it('der Meister (Verwalter) sieht alle Seiten', async () => {
    db([{ name: 'meister', level: 'admin' }]);
    const res = await request(app).get('/api/apps/1/nav').set('Authorization', `Bearer ${token}`);
    expect(res.body.data).toHaveLength(5);
  });
});
