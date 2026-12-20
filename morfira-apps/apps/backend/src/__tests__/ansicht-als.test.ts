import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * “Ansehen als Rolle” (view as role) (ADR 0334): the `X-Ansicht-Als` header, the write lock, the permission for it and
 * the places that compute with the viewed role instead of the person.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { leseAnsichtKopf, appDesPfads, liestNur } =
  await import('../services/seitenrecht/ansicht.js');
const { ROUTEN_KATEGORIE, VORSCHAU_LESEND } =
  await import('../services/seitenrecht/routen-inventar.js');
const { requireAuth, signToken, buildContextTree } = await import('../middleware/auth.js');
const { requireRole } = await import('../middleware/rbac.js');
const { sichtbareSeiten, startseiteFuer } = await import('../services/seitenrecht/sichtbar.js');
const { errorHandler } = await import('../middleware/error-handler.js');

/** Roles of test app 7: who is manager, which roles exist. */
const VERWALTER = new Set(['meister']);
const STUFEN: Record<string, string> = { meister: 'admin', buero: 'editor', geselle: 'viewer' };

function dbAntwort(sql: string, werte: unknown[] = []) {
  if (/AS ziel/.test(sql)) {
    const [, rolle, person] = werte as [number, string, string];
    return { rows: [{ ziel: STUFEN[rolle] ?? null, verwalter: VERWALTER.has(person) }] };
  }
  if (/SELECT level FROM app\.app_role WHERE app_id = \$1 AND name = \$2/.test(sql)) {
    const lvl = STUFEN[werte[1] as string];
    return { rows: lvl ? [{ level: lvl }] : [] };
  }
  if (/FROM app\.application_page WHERE app_id = \$1$/.test(sql.trim())) {
    return {
      rows: [
        { id: 1, parent_id: null, meta: {} },
        { id: 2, parent_id: null, meta: { roles: ['buero'] } },
        { id: 3, parent_id: 2, meta: {} },
      ],
    };
  }
  // A person's own roles (`rollenUndVerwalter`): the master craftsman is a manager.
  if (/SELECT r\.name, r\.level FROM app\.app_role r/.test(sql)) {
    const person = werte[1] as string;
    return { rows: STUFEN[person] ? [{ name: person, level: STUFEN[person] }] : [] };
  }
  // Membership for “Ansehen als Person” (ADR 0629): anna is a journeyman, nobody else is.
  if (/FROM app\.app_role r JOIN app\.app_role_member m/.test(sql)) {
    const [, rolle, person] = werte as [number, string, string];
    const rows = rolle === 'geselle' && person === 'anna' ? [{}] : [];
    return { rows, rowCount: rows.length };
  }
  if (/COUNT\(\*\) FROM app\.application_user_role/.test(sql)) {
    return { rows: [{ total: '3', role: 'admin' }] };
  }
  return { rows: [] };
}

beforeEach(() => {
  queryMock
    .mockReset()
    .mockImplementation(async (sql: string, werte?: unknown[]) => dbAntwort(sql, werte));
});

function token(username: string, extra: Record<string, unknown> = {}): string {
  return signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'local',
    roles: ['gruppe-x'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  });
}

/** A small router: requireAuth, then the route shows what it computes with. */
function testApp() {
  const app = express();
  app.use(express.json());
  const zeige = (req: express.Request, res: express.Response) =>
    res.json({ isAdmin: req.auth!.isAdmin, ansicht: req.auth!.ansicht ?? null });
  app.get('/api/apps/:appId/nav', requireAuth, zeige);
  app.post('/api/apps/:appId/pages/:pageId/resolve', requireAuth, zeige);
  app.post('/api/apps/:appId/records/:collection', requireAuth, requireRole('editor'), zeige);
  app.get('/api/apps/:appId/rollen', requireAuth, requireRole('admin'), zeige);
  app.get('/api/apps/:appId/lesen', requireAuth, requireRole('viewer'), zeige);
  app.use(errorHandler);
  return app;
}
const app = testApp();

describe('Kopf, Pfad und Lesen (pur)', () => {
  it('liest `<appId>:<rolle>` und nur das', () => {
    expect(leseAnsichtKopf('447:geselle')).toEqual({ appId: 447, rolle: 'geselle' });
    expect(leseAnsichtKopf('447:B%C3%BCro')).toEqual({ appId: 447, rolle: 'Büro' });
    expect(leseAnsichtKopf('geselle')).toBeNull();
    expect(leseAnsichtKopf('447:')).toBeNull();
    expect(leseAnsichtKopf('447:%E0%A4%A')).toBeNull();
    expect(leseAnsichtKopf(['447:geselle'])).toBeNull();
  });

  it('reads a person after `@`, each part encoded on its own (ADR 0629)', () => {
    expect(leseAnsichtKopf('447:geselle@anna')).toEqual({
      appId: 447,
      rolle: 'geselle',
      person: 'anna',
    });
    expect(leseAnsichtKopf('447:geselle@anna%40firma.de')).toEqual({
      appId: 447,
      rolle: 'geselle',
      person: 'anna@firma.de',
    });
    expect(leseAnsichtKopf('447:geselle@')).toBeNull();
  });

  it('kennt die App-Pfade, die Seiten-Hilfe und den Start-Aufruf', () => {
    expect(appDesPfads('/api/apps/447/nav', {})).toBe(447);
    expect(appDesPfads('/api/apps/447', {})).toBe(447);
    expect(appDesPfads('/api/help/pages/447', {})).toBe(447);
    expect(appDesPfads('/api/bootstrap', { appId: '447' })).toBe(447);
    expect(appDesPfads('/api/apps/share-targets', {})).toBeNull();
    expect(appDesPfads('/api/admin/apps/447', {})).toBeNull();
    expect(appDesPfads('/api/search', {})).toBeNull();
  });

  it('GET liest; POST nur, wenn das Inventar es als lesend führt', () => {
    expect(liestNur('GET', '/api/apps/7/records/x/schema')).toBe(true);
    expect(liestNur('POST', '/api/apps/7/pages/3/resolve')).toBe(true);
    expect(liestNur('POST', '/api/apps/7/pages/3/resolve/')).toBe(true);
    expect(liestNur('POST', '/api/apps/7/pages/3/elements/a1/page')).toBe(true);
    expect(liestNur('POST', '/api/apps/7/records/auftraege')).toBe(false);
    expect(liestNur('DELETE', '/api/apps/7/records/auftraege/5')).toBe(false);
    expect(liestNur('POST', '/api/apps/7/actions/4/run')).toBe(false);
    expect(liestNur('POST', '/api/apps/7/assistant/chat')).toBe(false);
    expect(liestNur('POST', '/api/apps/7/ai/chat')).toBe(false);
    expect(liestNur('PUT', '/api/apps/7/pages/3/elements/a1/layout')).toBe(false);
    // A reading pattern does not cover its extension.
    expect(liestNur('POST', '/api/apps/7/pages/3/resolve/mehr')).toBe(false);
  });

  it('Wächter: jeder lesende Eintrag ist eine Route des Inventars und kein GET', () => {
    for (const schluessel of VORSCHAU_LESEND) {
      expect(ROUTEN_KATEGORIE[schluessel], schluessel).toBeDefined();
      expect(schluessel.startsWith('GET '), schluessel).toBe(false);
    }
  });
});

describe('requireAuth mit X-Ansicht-Als', () => {
  it('Verwalter sieht als Geselle: ohne Admin-Flags, mit Stufe der Fachrolle', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:geselle');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      isAdmin: false,
      ansicht: { appId: 7, rolle: 'geselle', stufe: 'viewer' },
    });
  });

  it('globaler Admin darf es auch — und verliert dabei isAdmin', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('chefin', { isAdmin: true })}`)
      .set('X-Ansicht-Als', '7:buero');
    expect(r.status).toBe(200);
    expect(r.body.isAdmin).toBe(false);
    expect(r.body.ansicht.stufe).toBe('editor');
  });

  it('ohne Verwalter-Recht: 403 — niemand wählt sich so eine höhere Rolle', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('geselle')}`)
      .set('X-Ansicht-Als', '7:meister');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('VORSCHAU_VERBOTEN');
  });

  it('previews as a person of the role — and only as a member of it (ADR 0629)', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:geselle@anna');
    expect(r.status).toBe(200);
    expect(r.body.ansicht).toEqual({ appId: 7, rolle: 'geselle', stufe: 'viewer', person: 'anna' });
    const fremd = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:geselle@ben');
    expect(fremd.status).toBe(400);
    expect(fremd.body.code).toBe('VORSCHAU_PERSON_UNBEKANNT');
  });

  it('unbekannte Fachrolle: 400', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:azubi');
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('VORSCHAU_ROLLE_UNBEKANNT');
  });

  it('schreibend: 403 VORSCHAU_NUR_LESEN, bevor die Route oder die Datenbank etwas sieht', async () => {
    const r = await request(app)
      .post('/api/apps/7/records/auftraege')
      .set('Authorization', `Bearer ${token('chefin', { isAdmin: true })}`)
      .set('X-Ansicht-Als', '7:buero')
      .send({ data: { titel: 'x' } });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('VORSCHAU_NUR_LESEN');
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('lesendes POST (Seiten-Load) geht durch', async () => {
    const r = await request(app)
      .post('/api/apps/7/pages/3/resolve')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:geselle')
      .send({});
    expect(r.status).toBe(200);
    expect(r.body.ansicht.rolle).toBe('geselle');
  });

  it('requireRole rechnet mit der Stufe der Fachrolle', async () => {
    const verwalten = await request(app)
      .get('/api/apps/7/rollen')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:geselle');
    expect(verwalten.status).toBe(403);
    const ohne = await request(app)
      .get('/api/apps/7/rollen')
      .set('Authorization', `Bearer ${token('meister')}`);
    expect(ohne.status).toBe(200);
    const lesen = await request(app)
      .get('/api/apps/7/lesen')
      .set('Authorization', `Bearer ${token('meister')}`)
      .set('X-Ansicht-Als', '7:geselle');
    expect(lesen.status).toBe(200);
  });

  it('Kopf für eine andere App wird übergangen', async () => {
    const r = await request(app)
      .get('/api/apps/8/nav')
      .set('Authorization', `Bearer ${token('chefin', { isAdmin: true })}`)
      .set('X-Ansicht-Als', '7:geselle');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ isAdmin: true, ansicht: null });
  });

  it('an einem Gerät (PIN-Sitzung) gibt es keine Vorschau', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set('Authorization', `Bearer ${token('meister', { dev: { id: 1, login: 'tablet' } })}`)
      .set('X-Ansicht-Als', '7:geselle');
    expect(r.status).toBe(200);
    expect(r.body.ansicht).toBeNull();
  });

  it('eine `ansicht` im Token zählt nicht', async () => {
    const r = await request(app)
      .get('/api/apps/7/nav')
      .set(
        'Authorization',
        `Bearer ${token('geselle', { ansicht: { appId: 7, rolle: 'meister', stufe: 'admin' } })}`
      );
    expect(r.body.ansicht).toBeNull();
  });
});

describe('Sicht, Startseite und Kontext in der Vorschau', () => {
  const ansicht = { appId: 7, rolle: 'geselle', stufe: 'viewer' as const };

  it('sichtbareSeiten: die Sicht der Fachrolle, auch wenn die Person Verwalter ist', async () => {
    const sicht = await sichtbareSeiten(7, { isAdmin: false, username: 'meister', ansicht });
    expect(sicht).toEqual({
      gesperrt: new Set([2, 3]),
      nurLesen: new Set(),
      rollen: new Set(['geselle']),
    });
    // Without the preview the same master craftsman sees everything as app manager.
    const eigene = await sichtbareSeiten(7, { isAdmin: false, username: 'meister' });
    expect(eigene).toBe('alle');
  });

  it('startseiteFuer: die Startseite der angesehenen Fachrolle', async () => {
    queryMock.mockImplementation(async (sql: string, werte?: unknown[]) => {
      if (/FROM app\.app_role\s+WHERE app_id = \$1 AND name = \$2 AND start_page/.test(sql)) {
        return { rows: werte?.[1] === 'geselle' ? [{ start_page: 'baustelle' }] : [] };
      }
      if (/startPage/.test(sql)) return { rows: [{ start_page: 'cockpit' }] };
      if (/SELECT id, slug FROM app\.application_page/.test(sql)) {
        return {
          rows: [
            { id: 1, slug: 'baustelle' },
            { id: 2, slug: 'cockpit' },
          ],
        };
      }
      return { rows: [] };
    });
    expect(await startseiteFuer(7, { username: 'meister', ansicht }, 'alle')).toBe('baustelle');
  });

  it('buildContextTree: APP_ROLES = die Fachrolle, keine Gruppen des Verwalters', () => {
    const req = {
      auth: {
        userId: 1,
        username: 'meister',
        displayName: 'Meister',
        domain: 'local',
        roles: ['gruppe-x'],
        isAdmin: false,
        isSuperAdmin: false,
        ansicht,
      },
      headers: {},
      query: {},
    } as unknown as express.Request;
    const ctx = buildContextTree(req, { appId: 7, appName: 'Dach' });
    expect(ctx.user.ROLES).toEqual([]);
    expect(ctx.user.APP_ROLES).toEqual(['geselle']);
    expect(ctx.user.ANSICHT_ALS).toBe('geselle');
    const andere = buildContextTree(req, { appId: 8, appName: 'Andere' });
    expect(andere.user.ROLES).toEqual(['gruppe-x']);
    expect(andere.user.ANSICHT_ALS).toBeUndefined();
  });
});
