import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import request from 'supertest';

/**
 * ADR 0299 — **no role, no access**, not even reading and not in an app without any
 * assignment. Live, every account without a role read the Core console (zero assignments) and through its
 * data sources the keys, settings and audit of Core; the start redirect led it
 * there because `/api/apps` listed every app. This guard keeps list, bootstrap and push at the
 * same boundary as `requireRole` — and ensures that the old exception (“App ohne
 * Zuweisung = offen” (app without assignment = open)) comes back nowhere as a copy of its own.
 */
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const sendToUser = vi.fn();
const getConnectedUsers = vi.fn();
vi.mock('../services/sse-manager.js', async (orig) => ({
  ...(await orig<typeof import('../services/sse-manager.js')>()),
  sendToUser,
  getConnectedUsers,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { broadcastAppEvent } = await import('../services/events/app-event-broadcast.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const geselleToken = signToken({ ...base, username: 'geselle', roles: [], isAdmin: false });

const CONSOLE = 186; // not a single role assignment
const DACH = 447; // geselle is editor

const appZeile = (id: number, slug: string, name: string) => ({
  id,
  slug,
  name,
  meta: {},
  is_active: true,
  created_at: new Date('2026-10-01T00:00:00Z'),
  former_slugs: [],
});

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string, values?: unknown[]) => {
    if (
      sql.includes('FROM app.application a WHERE a.is_active') ||
      sql.includes('FROM app.application WHERE is_active')
    ) {
      return {
        rows: [
          appZeile(CONSOLE, 'core-console', 'Core Console'),
          appZeile(DACH, 'dach', 'Dachdeckerei'),
        ],
      };
    }
    if (sql.includes('SELECT app_id, role FROM app.application_user_role WHERE username = $1')) {
      return { rows: values?.[0] === 'geselle' ? [{ app_id: DACH, role: 'editor' }] : [] };
    }
    if (sql.includes('FROM app.application_page')) {
      return {
        rows: [{ id: 1, slug: 'start', parent_id: null, meta: { title: 'Start' }, sort_order: 0 }],
      };
    }
    if (sql.includes('FROM app.application_user_role WHERE app_id = $1 AND username = ANY($2)')) {
      const [appId, names] = values as [number, string[]];
      return { rows: appId === DACH && names.includes('geselle') ? [{ username: 'geselle' }] : [] };
    }
    return { rows: [], rowCount: 0 };
  });
  sendToUser.mockReset();
  getConnectedUsers.mockReset();
});

describe('GET /api/apps listet nur, was das Konto öffnen darf', () => {
  it('ein Konto sieht nur die Apps mit eigener Rolle — die App ohne Zuweisung nicht', async () => {
    const res = await request(app).get('/api/apps').set('Authorization', `Bearer ${geselleToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((a: { slug: string }) => a.slug)).toEqual(['dach']);
  });

  it('ein globaler Admin sieht alle', async () => {
    const res = await request(app).get('/api/apps').set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.data.map((a: { slug: string }) => a.slug)).toEqual(['core-console', 'dach']);
  });
});

describe('GET /api/bootstrap zieht dieselbe Grenze', () => {
  it('App-Liste ohne die Console, und deren Menü bleibt leer', async () => {
    const res = await request(app)
      .get(`/api/bootstrap?appId=${CONSOLE}`)
      .set('Authorization', `Bearer ${geselleToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.apps.map((a: { slug: string }) => a.slug)).toEqual(['dach']);
    expect(res.body.data.nav).toBeNull();
  });

  it('das Menü der eigenen App kommt mit', async () => {
    const res = await request(app)
      .get(`/api/bootstrap?appId=${DACH}`)
      .set('Authorization', `Bearer ${geselleToken}`);
    expect(res.body.data.nav).not.toBeNull();
  });
});

describe('GET /api/apps/:appId/nav', () => {
  it('die App ohne Zuweisung antwortet einem Konto mit 403 und nennt den Grund', async () => {
    queryMock.mockImplementationOnce(() => ({ rows: [{ total: '0', role: null }] }));
    const res = await request(app)
      .get(`/api/apps/${CONSOLE}/nav`)
      .set('Authorization', `Bearer ${geselleToken}`);
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('no role assignments');
  });
});

describe('Push (app:event) erreicht ohne Rolle niemanden außer Admins', () => {
  it('App ohne Zuweisung: nur der Admin bekommt das Ereignis', async () => {
    getConnectedUsers.mockReturnValue([
      { username: 'geselle', isAdmin: false },
      { username: 'admin', isAdmin: true },
    ]);
    await broadcastAppEvent(CONSOLE, 'x', undefined, 'action');
    expect(sendToUser.mock.calls.map((c) => c[0])).toEqual(['admin']);
  });

  it('eigene App: das Konto bekommt es', async () => {
    getConnectedUsers.mockReturnValue([{ username: 'geselle', isAdmin: false }]);
    await broadcastAppEvent(DACH, 'x', undefined, 'action');
    expect(sendToUser.mock.calls.map((c) => c[0])).toEqual(['geselle']);
  });
});

/** All source files of the backend except tests. */
function quellen(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : quellen(pfad);
    return pfad.endsWith('.ts') ? [pfad] : [];
  });
}

describe('Klassen-Wächter: keine eigene Kopie der alten Ausnahme', () => {
  // “Does the app have any assignments at all?” was the question on which the open read rule hung — whoever asks it
  // again rebuilds the exception. Only `requireRole` still asks it, for the error message.
  it('nur rbac.ts zählt die Zuweisungen einer App', () => {
    const src = join(import.meta.dirname, '..');
    const treffer = quellen(src)
      .filter((f) =>
        /COUNT\(\*\)\s+FROM\s+app\.application_user_role/i.test(readFileSync(f, 'utf-8'))
      )
      .map((f) => relative(src, f));
    expect(treffer).toEqual(['middleware/rbac.ts']);
  });
});
