import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0174 (finding 4): **every mutating admin route leaves an audit entry.**
 *
 * The guarantee lies in the construction, not in a list: `adminAuditTrail` sits in the admin router
 * **before** all sub-routers, so it sees every request. The test therefore checks
 * 1. the construction (the trail comes before every sub-router and every route — a router before
 *    it would bypass it, and that is exactly how the gap originally crept in),
 * 2. the exceptions (each hits an existing route, none is a PUT/PATCH),
 * 3. the behavior over real routes: an entry without its own audit, no duplicate with its own
 *    audit, none on rejection or exception, and never the request body.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { adminRouter } = await import('../routes/admin.js');
const { adminAuditTrail, ADMIN_AUDIT_EXEMPT, adminAuditTarget } =
  await import('../middleware/admin-audit.js');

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

interface Layer {
  handle: ((...a: unknown[]) => unknown) & { stack?: Layer[] };
  route?: { path: string; methods: Record<string, boolean> };
}

function auditInserts(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => String(sql).includes('INSERT INTO app.audit_log'))
    .map(([, params]) => params as unknown[]);
}

/** All routes below the admin router (path relative to the respective router). */
function routes(stack: Layer[]): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const [m, on] of Object.entries(layer.route.methods)) {
        if (on) out.push({ method: m.toUpperCase(), path: layer.route.path });
      }
    } else if (layer.handle.stack) {
      out.push(...routes(layer.handle.stack));
    }
  }
  return out;
}

beforeEach(() => {
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    if (String(sql).includes('UPDATE app.mcp_client')) return { rows: [], rowCount: 1 };
    if (String(sql).includes('RETURNING id')) return { rows: [{ id: 11 }], rowCount: 1 };
    if (String(sql).includes('SELECT app_id FROM app.application_page')) {
      return { rows: [{ app_id: 4 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});

/** The `finish` callback writes after the response — wait one tick. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('Bauform: die Spur sieht jede Admin-Anfrage', () => {
  const stack = (adminRouter as unknown as { stack: Layer[] }).stack;

  it('steht vor jedem Sub-Router und jeder Route des Admin-Routers', () => {
    const spur = stack.findIndex((l) => l.handle === adminAuditTrail);
    expect(spur).toBeGreaterThanOrEqual(0);
    const erstesZiel = stack.findIndex((l) => l.route || l.handle.stack);
    expect(erstesZiel).toBeGreaterThan(spur);
  });

  it('deckt eine plausible Zahl mutierender Routen ab (sonst läse der Test ins Leere)', () => {
    const mutierend = routes(stack).filter((r) =>
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method)
    );
    expect(mutierend.length).toBeGreaterThan(80);
  });

  it('jede Ausnahme trifft eine existierende Route und ist kein PUT/PATCH', () => {
    const alle = routes(stack);
    for (const ausnahme of ADMIN_AUDIT_EXEMPT) {
      expect(['POST', 'DELETE'], `${ausnahme.method} ${ausnahme.path}`).toContain(ausnahme.method);
      expect(ausnahme.reason.length, `${ausnahme.path}: Grund fehlt`).toBeGreaterThan(5);
      const treffer = alle.some(
        (r) =>
          r.method === ausnahme.method &&
          r.path !== '/' &&
          (r.path === ausnahme.path || ausnahme.path.endsWith(r.path))
      );
      expect(treffer, `verwaiste Ausnahme: ${ausnahme.method} ${ausnahme.path}`).toBe(true);
    }
  });
});

describe('Verhalten über echte Routen', () => {
  it('eine Route ohne eigenes Audit bekommt einen Eintrag — ohne Anfragekörper', async () => {
    const res = await request(app)
      .post('/api/admin/element-templates')
      .set('Authorization', `Bearer ${token}`)
      .send({ appId: 4, name: 'Vorlage', template: { geheim: 'Beispiel-Geheimwert-42' } });
    expect(res.status).toBe(201);
    await settle();
    const eintraege = auditInserts();
    expect(eintraege).toHaveLength(1);
    const [appId, nutzer, aktion, typ, , , nachher] = eintraege[0]!;
    // Here the app is in the body, not in the path — and the trail deliberately does not read that.
    expect(appId).toBeNull();
    expect(nutzer).toBe('pruefer');
    expect(aktion).toBe('admin:post');
    expect(typ).toBe('element-templates');
    expect(JSON.parse(String(nachher))).toEqual({
      method: 'POST',
      route: '/element-templates',
      status: 201,
    });
    expect(JSON.stringify(eintraege)).not.toContain('Beispiel-Geheimwert-42');
  });

  it('ohne App im Pfad wird die App über das Objekt zugeordnet (Seiten-Meta ändern)', async () => {
    const res = await request(app)
      .patch('/api/admin/pages/9/meta')
      .set('Authorization', `Bearer ${token}`)
      .send({ meta: { title: 'Neu' } });
    expect(res.status).toBe(200);
    await settle();
    const eintraege = auditInserts();
    expect(eintraege).toHaveLength(1);
    expect(eintraege[0]!.slice(0, 5)).toEqual([4, 'pruefer', 'admin:patch', 'pages', '9']);
  });

  it('keine Doppelung: eine Route, die selbst protokolliert, bekommt keinen zweiten Eintrag', async () => {
    const res = await request(app)
      .delete('/api/admin/mcp-clients/3')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    await settle();
    const eintraege = auditInserts();
    expect(eintraege).toHaveLength(1);
    expect(eintraege[0]![2]).toBe('delete');
  });

  it('eine abgelehnte Anfrage hinterlässt nichts', async () => {
    const res = await request(app)
      .delete('/api/admin/element-templates/keine-zahl')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    await settle();
    expect(auditInserts()).toHaveLength(0);
  });

  it('eine Ausnahme (Anwesenheits-Signal) hinterlässt nichts', async () => {
    const res = await request(app)
      .post('/api/admin/presence/page/5')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    await settle();
    expect(auditInserts()).toHaveLength(0);
  });
});

describe('adminAuditTarget (pur)', () => {
  it('liest App, Objekt-Typ und Kennung aus dem Pfad und ersetzt Kennungen im Muster', () => {
    expect(adminAuditTarget('/apps/7/pages')).toEqual({
      route: '/apps/:id/pages',
      objectType: 'pages',
      objectId: null,
      appId: 7,
    });
    expect(adminAuditTarget('/pages/42/ui-rules')).toEqual({
      route: '/pages/:id/ui-rules',
      objectType: 'pages',
      objectId: '42',
      appId: null,
    });
    expect(adminAuditTarget('/workflow-subscriptions/5')).toMatchObject({
      objectType: 'workflow-subscriptions',
      objectId: '5',
    });
  });
});
