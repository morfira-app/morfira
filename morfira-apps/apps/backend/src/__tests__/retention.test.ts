import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock the DB layer before any other import (CLAUDE.md test convention).
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const {
  listRetentionActions,
  getRetentionAction,
  anonymizeValue,
  anonymizeData,
  buildRecordDueQuery,
  cutoffDate,
  DEFAULT_RUN_HOUR,
  SYSTEM_RETENTION_TARGETS,
  getSystemTarget,
} = await import('../services/retention/index.js');
const { parseRunHour } = await import('../services/scheduling/daily-scheduler.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

/**
 * Architecture invariant (ADR 0045, analogous to engine-dispatch.test.ts): the retention runner
 * dispatches actions exclusively through the registry (`getRetentionAction`) — a new action
 * is a registry entry, not a runner change.
 */
describe('retention runner dispatch invariant', () => {
  const runnerSrc = readFileSync(
    fileURLToPath(new URL('../services/retention/runner.ts', import.meta.url)),
    'utf8'
  )
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

  it('does not branch on a literal action', () => {
    expect(runnerSrc).not.toMatch(/\bswitch\s*\(/);
    expect(runnerSrc).not.toMatch(/\baction\s*===\s*['"]/);
  });

  it('resolves handlers through getRetentionAction', () => {
    expect(runnerSrc).toMatch(/getRetentionAction\(/);
  });
});

describe('retention action registry', () => {
  it('ships the three built-in actions', () => {
    expect(listRetentionActions().sort()).toEqual(['anonymize', 'archive', 'delete']);
    for (const action of ['delete', 'archive', 'anonymize']) {
      expect(getRetentionAction(action)?.handler).toBeTypeOf('function');
    }
  });

  it('only anonymize narrows dueness (idempotency marker)', () => {
    expect(getRetentionAction('anonymize')?.dueWhere).toBe('anonymized_at IS NULL');
    expect(getRetentionAction('delete')?.dueWhere).toBeUndefined();
    expect(getRetentionAction('archive')?.dueWhere).toBeUndefined();
  });
});

describe('anonymizeValue / anonymizeData', () => {
  const KEY = 'x'.repeat(40);

  it('applies the three strategies', () => {
    process.env['SECRETS_KEY'] = KEY;
    expect(anonymizeValue('Max Muster', 'null')).toBeNull();
    expect(anonymizeValue('Max Muster', 'redact')).toBe('[redacted]');
    const hashed = anonymizeValue('Max Muster', 'hash');
    expect(hashed).toMatch(/^[0-9a-f]{16}$/);
    // hash stays stable per original value (groupability).
    expect(anonymizeValue('Max Muster', 'hash')).toBe(hashed);
  });

  // Audit S-19: before, unsalted SHA-256 — with values from a small value range (email, name)
  // a candidate list is enough to compute back the origin. That was not “anonymized”.
  it('pseudonymisiert mit dem Instanz-Schlüssel, nicht mit blankem SHA-256', async () => {
    const { createHash } = await import('node:crypto');
    process.env['SECRETS_KEY'] = KEY;
    const blank = createHash('sha256').update('Max Muster').digest('hex').slice(0, 16);
    expect(anonymizeValue('Max Muster', 'hash')).not.toBe(blank);
  });

  it('liefert mit einem anderen Schlüssel ein anderes Pseudonym', () => {
    process.env['SECRETS_KEY'] = KEY;
    const a = anonymizeValue('Max Muster', 'hash');
    process.env['SECRETS_KEY'] = 'y'.repeat(40);
    expect(anonymizeValue('Max Muster', 'hash')).not.toBe(a);
    process.env['SECRETS_KEY'] = KEY;
  });

  it('fällt ohne Schlüssel nicht still auf den schwachen Hash zurück', () => {
    // Failing visibly is better than writing weak pseudonyms that can later no
    // longer be told apart from strong ones. The runner logs the error per rule.
    const saved = process.env['SECRETS_KEY'];
    delete process.env['SECRETS_KEY'];
    expect(() => anonymizeValue('Max Muster', 'hash')).toThrow(/SECRETS_KEY/);
    if (saved !== undefined) process.env['SECRETS_KEY'] = saved;
  });

  it('leaves empty values untouched', () => {
    expect(anonymizeValue(null, 'redact')).toBeNull();
    expect(anonymizeValue(undefined, 'hash')).toBeUndefined();
    expect(anonymizeValue('', 'redact')).toBe('');
  });

  it('only touches the configured fields', () => {
    const out = anonymizeData({ name: 'Max', email: 'm@x.de', amount: 12 }, ['name'], 'redact');
    expect(out).toEqual({ name: '[redacted]', email: 'm@x.de', amount: 12 });
  });

  it('ignores configured fields missing from the record', () => {
    const out = anonymizeData({ amount: 12 }, ['name'], 'null');
    expect(out).toEqual({ amount: 12 });
  });
});

describe('buildRecordDueQuery', () => {
  const cutoff = new Date('2026-01-01T00:00:00Z');
  // Since ADR 0211 the runner reads the projection of the collection table; app and collection are in
  // the source, no longer in the parameters.
  const source = '(SELECT … FROM "crm"."contacts" x)';

  it('anchors on a column for created_at/updated_at', () => {
    const due = buildRecordDueQuery(
      { date_field: 'updated_at', action: 'delete' },
      cutoff,
      source
    );
    expect(due.sql).toContain(`FROM ${source} r`);
    expect(due.sql).toContain('updated_at < $1');
    expect(due.params).toEqual([cutoff]);
  });

  it('guards data-field anchors with an ISO regex before casting', () => {
    const due = buildRecordDueQuery(
      { date_field: 'invoiceDate', action: 'delete' },
      cutoff,
      source
    );
    expect(due.sql).toContain("(data ->> $1) ~ '^\\d{4}-\\d{2}-\\d{2}'");
    // The cast sits behind a validity check (ADR 0174) — otherwise a `2024-13-45` tips it over.
    expect(due.sql).toContain(
      "CASE WHEN (data ->> $1) ~ '^\\d{4}-\\d{2}-\\d{2}' AND pg_input_is_valid(data ->> $1, 'timestamptz') THEN (data ->> $1)::timestamptz END < $2"
    );
    expect(due.params).toEqual(['invoiceDate', cutoff]);
  });

  it('treats each record once for anonymize (anonymized_at guard)', () => {
    const due = buildRecordDueQuery(
      { date_field: 'created_at', action: 'anonymize' },
      cutoff,
      source
    );
    expect(due.sql).toContain('anonymized_at IS NULL');
  });

  it('omits the guard for delete so anonymized records keep aging out', () => {
    const due = buildRecordDueQuery(
      { date_field: 'created_at', action: 'delete' },
      cutoff,
      source
    );
    expect(due.sql).not.toContain('anonymized_at');
  });
});

describe('cutoffDate / parseRunHour', () => {
  it('subtracts whole days', () => {
    const now = new Date('2026-07-02T12:00:00Z');
    expect(cutoffDate(30, now).toISOString()).toBe('2026-06-02T12:00:00.000Z');
  });

  it('falls back to the default hour for missing or invalid settings', () => {
    expect(parseRunHour(null, DEFAULT_RUN_HOUR)).toBe(DEFAULT_RUN_HOUR);
    expect(parseRunHour('abc', DEFAULT_RUN_HOUR)).toBe(DEFAULT_RUN_HOUR);
    expect(parseRunHour('24', DEFAULT_RUN_HOUR)).toBe(DEFAULT_RUN_HOUR);
    expect(parseRunHour('0', DEFAULT_RUN_HOUR)).toBe(0);
    expect(parseRunHour('23', DEFAULT_RUN_HOUR)).toBe(23);
  });
});

describe('system retention targets', () => {
  it('never deletes unfinished runs', () => {
    expect(getSystemTarget('action_runs')?.extraWhere).toContain("'running'");
    expect(getSystemTarget('workflow_runs')?.extraWhere).toContain("'waiting'");
  });

  it('all catalog keys resolve', () => {
    for (const t of SYSTEM_RETENTION_TARGETS) expect(getSystemTarget(t.key)).toBe(t);
  });
});

describe('POST /api/admin/retention/policies', () => {
  it('rejects a records target without collection', async () => {
    const res = await request(app)
      .post('/api/admin/retention/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetKind: 'records', appId: 1, retentionDays: 30, action: 'delete' });
    expect(res.status).toBe(400);
  });

  it('rejects archive on a system target', async () => {
    const res = await request(app)
      .post('/api/admin/retention/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetKind: 'system', systemTable: 'events', retentionDays: 30, action: 'archive' });
    expect(res.status).toBe(400);
  });

  it('rejects anonymize without fields', async () => {
    const res = await request(app)
      .post('/api/admin/retention/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        targetKind: 'records',
        appId: 1,
        collection: 'contacts',
        retentionDays: 30,
        action: 'anonymize',
      });
    expect(res.status).toBe(400);
  });

  it('rejects an unknown system target', async () => {
    const res = await request(app)
      .post('/api/admin/retention/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetKind: 'system', systemTable: 'nope', retentionDays: 30, action: 'delete' });
    expect(res.status).toBe(400);
  });

  it('creates a valid records policy (inactive by default)', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO app.retention_policy')) {
        return Promise.resolve({ rows: [{ id: 5 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .post('/api/admin/retention/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        targetKind: 'records',
        appId: 1,
        collection: 'contacts',
        dateField: 'created_at',
        retentionDays: 30,
        action: 'delete',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.id).toBe(5);
    const insert = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.retention_policy')
    );
    expect(insert?.[1]?.[9]).toBe(false); // is_active default
  });

  it('returns 403 when the retention feature is disabled', async () => {
    queryMock.mockImplementation((sql: string, params?: unknown[]) => {
      if (
        sql.includes('SELECT value FROM app.instance_setting') &&
        params?.[0] === 'features.retention'
      ) {
        return Promise.resolve({ rows: [{ value: 'false' }] });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .post('/api/admin/retention/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        targetKind: 'records',
        appId: 1,
        collection: 'contacts',
        retentionDays: 30,
        action: 'delete',
      });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FEATURE_DISABLED');
  });
});

describe('retention run/preview routes', () => {
  it('404s a preview for a missing policy', async () => {
    const res = await request(app)
      .get('/api/admin/retention/policies/99/preview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('previews the due count of a system policy', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('FROM app.retention_policy WHERE id')) {
        return Promise.resolve({
          rows: [
            {
              id: 3,
              target_kind: 'system',
              app_id: null,
              collection: null,
              system_table: 'events',
              date_field: 'created_at',
              retention_days: 30,
              action: 'delete',
              action_config: {},
              is_active: true,
            },
          ],
        });
      }
      if (sql.includes('COUNT(*)')) return Promise.resolve({ rows: [{ count: 42 }] });
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .get('/api/admin/retention/policies/3/preview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.count).toBe(42);
  });
});
