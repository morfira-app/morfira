import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import request from 'supertest';

/**
 * ADR 0452 — **the Core administration only for instance admins**, on the server and at **one**
 * place (`middleware/rbac.ts`).
 *
 * Spike V4 found: an action from the page required `editor` and the action's `minRole` — 65
 * of the console's 88 actions could have been triggered by a person with the level `editor` on this app,
 * and they run with Core's admin key. Nobody had the role; the lock was a
 * habit, not a construction.
 *
 * The guard pins down:
 * - **every** runtime route under `/api/apps/:appId` goes through `requireRole`/`requireAppAccess`
 *   (the lock sits there) or `requireAdmin` — a new route without it stands out here; the one
 *   exception (access request, anyone may ask) checks the lock itself;
 * - loading pages, reloading (`/resolve`), triggering actions, the list of apps and an
 *   access request reject a person with `editor` at the Core administration — likewise with `admin`
 *   at the app; Knowledge stays open to people with a role; the instance admin gets in;
 * - the person's level (`getUserAppRole`, a person's agent over MCP) is `null` at the
 *   Core administration.
 */
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { setzeBestandteileFuerTest } = await import('../services/bestandteile.js');
const { getUserAppRole } = await import('../middleware/rbac.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const editorToken = signToken({ ...base, username: 'geselle', roles: [], isAdmin: false });

const CORE = 186;
const WISSEN = 252;
const DACH = 447;
/** The person's level at every app — even `admin` at the app does not open the Core administration. */
let stufe: string = 'editor';

beforeEach(() => {
  stufe = 'editor';
  setzeBestandteileFuerTest([
    [CORE, 'core-verwaltung'],
    [WISSEN, 'wissen'],
  ]);
  queryMock.mockReset().mockImplementation((sql: string) => {
    if (sql.includes('AS total') && sql.includes('AS role')) {
      return { rows: [{ total: '1', role: stufe }] };
    }
    if (sql.includes('SELECT app_id, role FROM app.application_user_role WHERE username = $1')) {
      return {
        rows: [CORE, WISSEN, DACH].map((app_id) => ({ app_id, role: stufe })),
      };
    }
    if (sql.includes('SELECT role FROM app.application_user_role WHERE app_id = $1')) {
      return { rows: [{ role: stufe }] };
    }
    if (sql.includes('FROM app.application a WHERE a.is_active')) {
      return {
        rows: [CORE, WISSEN, DACH].map((id) => ({
          id,
          slug: `a${id}`,
          name: `App ${id}`,
          meta: {},
          is_active: true,
          created_at: new Date('2026-10-01T00:00:00Z'),
          former_slugs: [],
          system_key: id === CORE ? 'core-verwaltung' : id === WISSEN ? 'wissen' : null,
        })),
      };
    }
    return { rows: [], rowCount: 0 };
  });
});
afterEach(() => setzeBestandteileFuerTest(null));

const SPERRE = /instance administrators only/;

/** The runtime paths that V4 means: load, reload, trigger, menu, request access. */
const WEGE: Array<{ name: string; feuer: (appId: number, token: string) => request.Test }> = [
  {
    name: 'Seite laden',
    feuer: (id, tk) =>
      request(app).get(`/api/apps/${id}/pages/models`).set('Authorization', `Bearer ${tk}`),
  },
  {
    name: 'Menü',
    feuer: (id, tk) => request(app).get(`/api/apps/${id}/nav`).set('Authorization', `Bearer ${tk}`),
  },
  {
    name: 'nachladen (/resolve)',
    feuer: (id, tk) =>
      request(app)
        .post(`/api/apps/${id}/pages/5/resolve`)
        .set('Authorization', `Bearer ${tk}`)
        .send({ elementIds: [1], context: {} }),
  },
  {
    name: 'Aktion auslösen',
    feuer: (id, tk) =>
      request(app)
        .post(`/api/apps/${id}/actions/9/run`)
        .set('Authorization', `Bearer ${tk}`)
        .send({ params: {} }),
  },
  {
    name: 'Zugriff erbitten',
    feuer: (id, tk) =>
      request(app)
        .post(`/api/apps/${id}/access-requests`)
        .set('Authorization', `Bearer ${tk}`)
        .send({ requestedRole: 'viewer' }),
  },
];

describe('Die Core-Verwaltung weist Nicht-Admins an jeder Laufzeit-Route ab (ADR 0452, E4)', () => {
  for (const weg of WEGE) {
    it(`${weg.name}: editor an der App → 403`, async () => {
      const res = await weg.feuer(CORE, editorToken);
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(SPERRE);
    });

    it(`${weg.name}: admin an der App → trotzdem 403 (nur Instanz-Admins)`, async () => {
      stufe = 'admin';
      const res = await weg.feuer(CORE, editorToken);
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(SPERRE);
    });

    it(`${weg.name}: Wissen bleibt für Personen mit Rolle offen`, async () => {
      const res = await weg.feuer(WISSEN, editorToken);
      expect(res.body.message ?? '').not.toMatch(SPERRE);
    });

    // Requesting access is pointless for the instance admin — they have access without a role (below).
    if (weg.name !== 'Zugriff erbitten') {
      it(`${weg.name}: der Instanz-Admin kommt durch die Sperre`, async () => {
        const res = await weg.feuer(CORE, adminToken);
        expect(res.body.message ?? '').not.toMatch(SPERRE);
      });
    }
  }

  it('Zugriff erbitten: auch ein Instanz-Admin legt an der Core-Verwaltung keine Anfrage an (ADR 0453)', async () => {
    const res = await request(app)
      .post(`/api/apps/${CORE}/access-requests`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ requestedRole: 'viewer' });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(SPERRE);
  });

  it('die Liste der Apps nennt sie einer Person mit Rolle nicht', async () => {
    const res = await request(app).get('/api/apps').set('Authorization', `Bearer ${editorToken}`);
    expect(res.status).toBe(200);
    const ids = (res.body.data as Array<{ id: number }>).map((a) => a.id);
    expect(ids).toContain(WISSEN);
    expect(ids).toContain(DACH);
    expect(ids).not.toContain(CORE);
  });

  it('die Stufe der Person ist dort `null` — auch für ihren Agenten über MCP', async () => {
    expect(await getUserAppRole(CORE, 'geselle')).toBeNull();
    expect(await getUserAppRole(WISSEN, 'geselle')).toBe('editor');
  });
});

describe('Jede Laufzeit-Route unter `/api/apps/:appId` geht durch die Sperre (ADR 0452)', () => {
  const quelle = readFileSync(fileURLToPath(new URL('../routes/apps.ts', import.meta.url)), 'utf8');
  /** Routes that check the lock themselves — with a reason. */
  const SELBST_GEPRUEFT: Record<string, string> = {
    'post /:appId/access-requests':
      'Wer keine Rolle hat, darf fragen — darum kein requireRole; die Route ruft nurInstanzAdminsSperre.',
  };

  const routen = [
    ...quelle.matchAll(
      /appsRouter\.(get|post|put|patch|delete|use)\(\s*'([^']*)'([\s\S]*?)(async \(|\w+Router\))/g
    ),
  ]
    .filter((m) => (m[2] ?? '').includes(':appId'))
    .map((m) => ({ schluessel: `${m[1]} ${m[2]}`, middleware: m[3] ?? '' }));

  it('findet die Routen (sonst prüft der Wächter nichts)', () => {
    expect(routen.length).toBeGreaterThan(60);
  });

  it('jede trägt requireRole, requireAppAccess oder requireAdmin — oder steht begründet in der Liste', () => {
    const ohne = routen
      .filter((r) => !/require(Role|AppAccess|Admin)\b/.test(r.middleware))
      .map((r) => r.schluessel)
      .filter((s) => !(s in SELBST_GEPRUEFT));
    expect(ohne).toEqual([]);
  });

  it('die Ausnahmen gibt es, und sie prüfen die Sperre wirklich', () => {
    for (const s of Object.keys(SELBST_GEPRUEFT)) {
      expect(routen.map((r) => r.schluessel)).toContain(s);
    }
    const zugriff = quelle.slice(quelle.indexOf("'/:appId/access-requests',"));
    expect(zugriff.slice(0, 900)).toContain('await nurInstanzAdminsSperre(appId)');
  });

  it('die Sperre sitzt in `pruefeAppRolle` (hinter `requireRole`), `assertActionRunnable` und `getUserAppRole`', () => {
    const rbac = readFileSync(
      fileURLToPath(new URL('../middleware/rbac.ts', import.meta.url)),
      'utf8'
    );
    for (const fn of [
      'export async function pruefeAppRolle',
      'export async function assertActionRunnable',
      'export async function getUserAppRole',
    ]) {
      const rumpf = rbac.slice(rbac.indexOf(fn), rbac.indexOf(fn) + 900);
      expect(rumpf, fn).toContain('nurInstanzAdminsSperre(appId)');
    }
    // `requireRole` is the check of `pruefeAppRolle` as middleware (§ 8h U2) — it must call it.
    const mw = rbac.slice(rbac.indexOf('export function requireRole'));
    expect(mw.slice(0, 900)).toContain('await pruefeAppRolle(');
  });
});

describe('GET /api/admin/bestandteile — woher die Verwaltung die App nimmt (ADR 0452)', () => {
  it('nur für Instanz-Admins', async () => {
    const res = await request(app)
      .get('/api/admin/bestandteile')
      .set('Authorization', `Bearer ${editorToken}`);
    expect(res.status).toBe(403);
  });

  it('nennt jeden Bestandteil — mit App und Abgleich, oder ausdrücklich ohne', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('WHERE system_key IS NOT NULL')) {
        return {
          rows: [
            {
              id: CORE,
              slug: 'core-console',
              name: 'KI-Verwaltung',
              is_active: true,
              system_key: 'core-verwaltung',
            },
          ],
        };
      }
      if (sql.includes('FROM app.bestandteil_abgleich')) {
        return {
          rows: [
            {
              system_key: 'core-verwaltung',
              angewandt_am: new Date('2026-11-14T08:00:00Z'),
              letzter_fehler: null,
              geprueft_am: new Date('2026-11-14T08:00:01Z'),
            },
          ],
        };
      }
      return { rows: [] };
    });
    const res = await request(app)
      .get('/api/admin/bestandteile')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        schluessel: 'core-verwaltung',
        app: { id: CORE, slug: 'core-console', name: 'KI-Verwaltung', isActive: true },
        abgleich: {
          angewandtAm: '2026-11-14T08:00:00.000Z',
          letzterFehler: null,
          geprueftAm: '2026-11-14T08:00:01.000Z',
        },
      },
      { schluessel: 'wissen', app: null, abgleich: null },
    ]);
  });
});
