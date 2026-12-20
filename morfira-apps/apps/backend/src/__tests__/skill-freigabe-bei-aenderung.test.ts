import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

/**
 * New content of an active skill goes live only through the same bolts as every activation
 * (ADR 0172).
 *
 * `activateSkill` checks the module switch and the two-person approval; `updateSkill` and
 * `restoreSkillVersion` applied new `provides` of an active skill immediately, without either. With
 * `SKILL_REQUIRE_APPROVAL` one could thus get a harmless skill approved and push different content in via
 * `PUT /api/admin/skills/:id` that no second admin had ever seen.
 */

const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { config } = await import('../config.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'zweiter-admin',
  displayName: 'Zweiter Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

const manifest = (version: string, typeKey: string) => ({
  meta: { key: 'probe-skill', version, name: 'Probe' },
  provides: [{ seam: 'element-type', content: { typeKey, baseType: 'kpi', label: 'Probe' } }],
  requires: ['seam:register:element-type'],
  assets: [],
});
const FREIGEGEBEN = manifest('1.0.0', 'harmlos');
const NACHGESCHOBEN = manifest('1.1.0', 'nachgeschoben');

function skillRow(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    key: 'probe-skill',
    name: 'Probe',
    version: '1.0.0',
    description: null,
    author: null,
    source: 'manual',
    status: 'active',
    manifest: FREIGEGEBEN,
    signature: null,
    installed_at: new Date(),
    installed_by: 'erster-admin',
    approved_by: 'zweiter-admin',
    approved_at: new Date(),
    created_by: 'erster-admin',
    created_at: new Date(),
    ...over,
  };
}

let skillsAus = false;
let aktualisiert: unknown[] | undefined;
const clientCalls: string[] = [];

function clientImpl(text: string, values?: unknown[]) {
  clientCalls.push(text);
  if (text.startsWith('SELECT DISTINCT scope')) {
    return { rows: [{ scope: 'element.kpi' }], rowCount: 1 };
  }
  if (/^UPDATE app\.skill\s+SET/.test(text)) {
    aktualisiert = values;
    return { rows: [skillRow()], rowCount: 1 };
  }
  if (text.includes('COALESCE(MAX(version)')) return { rows: [{ n: 2 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}

beforeEach(() => {
  skillsAus = false;
  aktualisiert = undefined;
  clientCalls.length = 0;
  queryMock.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.startsWith('SELECT * FROM app.skill WHERE id')) {
      return { rows: [skillRow()], rowCount: 1 };
    }
    if (sql.includes('SELECT snapshot FROM app.skill_version')) {
      return { rows: [{ snapshot: { manifest: NACHGESCHOBEN, version: '1.1.0' } }], rowCount: 1 };
    }
    if (sql.includes('instance_setting') && params[0] === 'features.skills' && skillsAus) {
      return { rows: [{ value: 'false' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  connectMock
    .mockReset()
    .mockResolvedValue({ query: vi.fn(clientImpl), release: vi.fn() });
});

afterEach(() => {
  config.skillRequireApproval = false;
});

/** Was the new content applied? The element-type seam creates its manifest for that. */
const neuerInhaltAngewandt = () =>
  clientCalls.some((t) => t.includes('INSERT INTO app.element_type_manifest'));
/** The status that the row carries after writing (last parameter of the UPDATE statement). */
const neuerStatus = () => aktualisiert?.[aktualisiert.length - 1];

const update = () =>
  request(app)
    .put('/api/admin/skills/1')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ manifest: NACHGESCHOBEN });
const restore = () =>
  request(app)
    .post('/api/admin/skills/1/versions/2/restore')
    .set('Authorization', `Bearer ${adminToken}`)
    .send();

describe('Skill-Änderung mit Zwei-Personen-Freigabe (ADR 0172)', () => {
  it('ein Update macht einen aktiven Skill zum Entwurf, statt den neuen Inhalt anzuwenden', async () => {
    config.skillRequireApproval = true;
    const res = await update();

    expect(res.status).toBe(200);
    expect(neuerInhaltAngewandt(), 'der ungeprüfte Inhalt geht nicht live').toBe(false);
    expect(neuerStatus()).toBe('draft');
    expect(clientCalls.some((t) => t.includes('DELETE FROM app.element_type_manifest'))).toBe(true);
  });

  it('der Rückgriff auf eine Version ebenso — und er setzt die Freigabe zurück', async () => {
    config.skillRequireApproval = true;
    const res = await restore();

    expect(res.status).toBe(200);
    expect(neuerInhaltAngewandt()).toBe(false);
    expect(neuerStatus()).toBe('draft');
    const sql = clientCalls.find((t) => /^UPDATE app\.skill\s+SET/.test(t)) ?? '';
    expect(sql).toMatch(/approved_by = NULL/);
  });
});

describe('Skill-Änderung bei abgeschaltetem Skill-Modul (ADR 0172)', () => {
  it('ein Update eines aktiven Skills wird abgewiesen, bevor etwas geschrieben wird', async () => {
    skillsAus = true;
    const res = await update();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FEATURE_DISABLED');
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('der Rückgriff auf eine Version ebenso', async () => {
    skillsAus = true;
    const res = await restore();

    expect(res.status).toBe(403);
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('ein neuer Skill mit activate: true ebenso', async () => {
    skillsAus = true;
    const res = await request(app)
      .post('/api/admin/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manifest: FREIGEGEBEN, activate: true });

    expect(res.status).toBe(403);
    expect(connectMock).not.toHaveBeenCalled();
  });
});

describe('Skill-Änderung ohne Freigabe-Pflicht (Bestand)', () => {
  it('wendet den neuen Inhalt eines aktiven Skills wie bisher sofort an', async () => {
    const res = await update();

    expect(res.status).toBe(200);
    expect(neuerInhaltAngewandt()).toBe(true);
    expect(neuerStatus()).toBe('active');
  });
});
