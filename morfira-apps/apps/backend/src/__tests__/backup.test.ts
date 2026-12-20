import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock the DB layer before any other import (CLAUDE.md test convention).
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { backupDirName, selectBackupsToPrune, buildManifest, isBackupConfigured } =
  await import('../services/backup/index.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('backupDirName', () => {
  it('matches the scripts/backup.sh layout (morfira-YYYYMMDD-HHMMSS)', () => {
    const name = backupDirName(new Date(2026, 6, 2, 2, 5, 9));
    expect(name).toBe('morfira-20260702-020509');
  });
});

describe('selectBackupsToPrune', () => {
  const entries = [
    'morfira-20260628-020000',
    'morfira-20260629-020000',
    'morfira-20260630-020000',
    'morfira-20260701-020000',
  ];

  it('keeps the newest N and prunes the rest', () => {
    expect(selectBackupsToPrune(entries, 2)).toEqual([
      'morfira-20260628-020000',
      'morfira-20260629-020000',
    ]);
  });

  it('never touches foreign entries in the target directory', () => {
    const mixed = [...entries, 'lost+found', 'morfira-manuell', 'env.backup'];
    const pruned = selectBackupsToPrune(mixed, 1);
    expect(pruned).not.toContain('lost+found');
    expect(pruned).not.toContain('morfira-manuell');
    expect(pruned).not.toContain('env.backup');
    expect(pruned).toHaveLength(3);
  });

  it('prunes nothing while at or below the keep count (or keep < 1)', () => {
    expect(selectBackupsToPrune(entries, 4)).toEqual([]);
    expect(selectBackupsToPrune(entries, 10)).toEqual([]);
    expect(selectBackupsToPrune(entries, 0)).toEqual([]);
  });
});

describe('buildManifest', () => {
  it('flags the missing env.backup and both artifact sizes', () => {
    const manifest = buildManifest(
      {
        createdAt: new Date('2026-07-02T02:00:00Z'),
        dbSizeBytes: 1234,
        resourcesSizeBytes: 567,
      },
      'de'
    );
    expect(manifest).toContain('env.backup ist NICHT enthalten');
    expect(manifest).toContain('1234 bytes');
    expect(manifest).toContain('apps_resources.tgz (567 bytes)');
    expect(manifest).toContain('scripts/restore.sh');
    const en = buildManifest(
      { createdAt: new Date('2026-07-02T02:00:00Z'), dbSizeBytes: 1234, resourcesSizeBytes: 567 },
      'en'
    );
    expect(en).toContain('env.backup is NOT included');
    expect(en).toContain('apps_resources.tgz (567 bytes)');
  });

  it('marks skipped resources', () => {
    const manifest = buildManifest(
      {
        createdAt: new Date(),
        dbSizeBytes: 1,
        resourcesSizeBytes: null,
      },
      'de'
    );
    expect(manifest).toContain('keine vorhanden');
    expect(
      buildManifest({ createdAt: new Date(), dbSizeBytes: 1, resourcesSizeBytes: null }, 'en')
    ).toContain('none present');
  });
});

describe('backups admin routes', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/admin/backups');
    expect(res.status).toBe(401);
  });

  it('reports status and runs', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes("status = 'success'")) {
        return Promise.resolve({ rows: [{ finished_at: '2026-07-02T02:00:05Z' }] });
      }
      if (sql.includes('FROM app.backup_run')) {
        return Promise.resolve({
          rows: [
            {
              id: 7,
              started_at: '2026-07-02T02:00:00Z',
              finished_at: '2026-07-02T02:00:05Z',
              status: 'success',
              directory: 'morfira-20260702-020000',
              size_bytes: '2048',
              started_by: 'system:backup',
              error: null,
            },
          ],
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .get('/api/admin/backups')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.status.lastSuccessAt).toBe('2026-07-02T02:00:05Z');
    expect(res.body.data.runs[0].directory).toBe('morfira-20260702-020000');
  });

  it('rejects a manual run while unconfigured (no BACKUP_DIR in tests)', async () => {
    expect(isBackupConfigured()).toBe(false);
    const res = await request(app)
      .post('/api/admin/backups/run')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('returns 403 when the backups feature is disabled', async () => {
    queryMock.mockImplementation((sql: string, params?: unknown[]) => {
      if (
        sql.includes('SELECT value FROM app.instance_setting') &&
        params?.[0] === 'features.backups'
      ) {
        return Promise.resolve({ rows: [{ value: 'false' }] });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .post('/api/admin/backups/run')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FEATURE_DISABLED');
  });
});
