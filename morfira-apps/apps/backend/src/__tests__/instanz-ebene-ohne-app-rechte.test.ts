import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';

/**
 * The instance level without an app in the address (ADR 0434) — who protects the new app-less
 * pages?
 *
 * Like all administration pages, the UI checks only the login at the route (`_auth`); the menu
 * shows the instance level only to instance admins. **The server checks the permission**, at every
 * endpoint the pages call: `/api/admin/*` sits behind `requireAdmin` (`routes/admin.ts`). Listed
 * here is every endpoint that the workflow list, the workflow editor and the “Bausteine” (building
 * blocks) bundle read — including the app-bound calculation rules and optimization models, which
 * now choose their app via `?app=`. A person without admin permission gets 403 everywhere, even
 * with a valid session.
 */
const app = createApp();

const userToken = signToken({
  userId: 2,
  username: 'meister',
  displayName: 'Meister',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

const LESEND = [
  // Workflow list and editor
  '/api/admin/workflows',
  '/api/admin/workflows/1',
  '/api/admin/workflows/1/versions',
  '/api/admin/monitoring/runs/workflow/1',
  // Bausteine: Step-Typen, Skills, Vorlagen
  '/api/admin/action-step-types',
  '/api/admin/skills',
  '/api/admin/skill-catalog',
  '/api/admin/app-templates',
  // Bausteine, app-gebunden
  '/api/admin/apps/1/js-functions',
  '/api/admin/apps/1/solver-models',
];

const SCHREIBEND: Array<['post' | 'put' | 'delete', string]> = [
  ['post', '/api/admin/workflows'],
  ['put', '/api/admin/workflows/1'],
  ['delete', '/api/admin/workflows/1'],
  ['post', '/api/admin/workflows/1/run'],
  ['post', '/api/admin/workflows/1/subscriptions'],
  ['put', '/api/admin/apps/1/js-functions/brutto'],
  ['put', '/api/admin/apps/1/solver-models/touren'],
];

describe('Die app-losen Instanz-Seiten sind serverseitig admin-only (ADR 0434)', () => {
  for (const pfad of LESEND) {
    it(`GET ${pfad} → 403 ohne Admin-Recht`, async () => {
      const res = await request(app).get(pfad).set('Authorization', `Bearer ${userToken}`);
      expect(res.status).toBe(403);
    });
  }

  for (const [methode, pfad] of SCHREIBEND) {
    it(`${methode.toUpperCase()} ${pfad} → 403 ohne Admin-Recht`, async () => {
      const res = await request(app)
        [methode](pfad)
        .set('Authorization', `Bearer ${userToken}`)
        .send({});
      expect(res.status).toBe(403);
    });
  }

  it('ohne Sitzung: 401', async () => {
    const res = await request(app).get('/api/admin/workflows');
    expect(res.status).toBe(401);
  });
});
