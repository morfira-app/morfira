import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0186: the evaluation of the measure mode, `GET /api/admin/operations/ai-usage/pii`.
 *
 * First the boundary — global admins only: where personal data shows up in operation (per app, per
 * kind) is itself information worth protecting. Then the calculation: hits per type, app, kind and
 * connection, share of calls with hits, files to external connections, incomplete measurements —
 * and explicitly `mode: 'measure'`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'verwalterin' : 'nutzerin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

/** A group row (app × kind × connection), as `pg` returns it — counts as text. */
function gruppe(
  app: [string, string],
  kind: string,
  connection: string,
  z: { calls: number; treffer: number; dateien?: number; unvollstaendig?: number },
  heute: { calls: number; treffer: number; dateien?: number } = { calls: 0, treffer: 0 }
) {
  return {
    app_key: app[0],
    app_label: app[1],
    kind,
    connection,
    calls: String(z.calls),
    calls_with_hits: String(z.treffer),
    files: String(z.dateien ?? 0),
    incomplete: String(z.unvollstaendig ?? 0),
    today_calls: String(heute.calls),
    today_calls_with_hits: String(heute.treffer),
    today_files: heute.dateien === undefined ? null : String(heute.dateien),
    today_incomplete: '0',
  };
}

function typ(
  appKey: string,
  kind: string,
  connection: string,
  type: string,
  hits: number,
  calls: number,
  todayHits: number | null = null
) {
  return {
    app_key: appKey,
    kind,
    connection,
    type,
    hits: String(hits),
    calls: String(calls),
    today_hits: todayHits === null ? null : String(todayHits),
  };
}

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string) => {
    const rows = (r: unknown[]) => Promise.resolve({ rows: r, rowCount: r.length });
    if (sql.includes('jsonb_each_text')) {
      return rows([
        typ('4', 'chat', 'openrouter', 'email', 7, 5, 2),
        typ('4', 'chat', 'openrouter', 'phone', 3, 2),
        typ('', 'builder', 'openrouter', 'email', 4, 4, 1),
        typ('', 'builder', 'openrouter', 'iban', 1, 1),
        // A type that this version does not know (newer row) does not distort the sum.
        typ('', 'builder', 'openrouter', 'unbekannt', 9, 1),
      ]);
    }
    if (sql.includes('pii_incomplete')) {
      return rows([
        gruppe(
          ['4', 'Kundenakte'],
          'chat',
          'openrouter',
          { calls: 10, treffer: 5 },
          {
            calls: 3,
            treffer: 2,
          }
        ),
        gruppe(
          ['', ''],
          'builder',
          'openrouter',
          { calls: 6, treffer: 4, unvollstaendig: 1 },
          {
            calls: 1,
            treffer: 1,
          }
        ),
        gruppe(['7', 'Belege'], 'extract', 'openrouter', { calls: 4, treffer: 0, dateien: 4 }),
      ]);
    }
    if (sql.includes('MIN(u.created_at)')) {
      return rows([{ period: '145', today: '12', since: '2026-09-27T08:00:00.000Z' }]);
    }
    return rows([]);
  });
});

describe('GET /api/admin/operations/ai-usage/pii', () => {
  it('ist nur für Admins', async () => {
    const res = await request(app)
      .get('/api/admin/operations/ai-usage/pii')
      .set('Authorization', `Bearer ${token(false)}`);
    expect(res.status).toBe(403);
    const ohne = await request(app).get('/api/admin/operations/ai-usage/pii');
    expect(ohne.status).toBe(401);
  });

  it('liefert die Aggregate — als Messmodus gekennzeichnet', async () => {
    const res = await request(app)
      .get('/api/admin/operations/ai-usage/pii')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.mode).toBe('measure');
    expect(d.days).toBe(30);
    expect(d.measuredSince).toBe('2026-09-27T08:00:00.000Z');
    expect(d.allCalls).toEqual({ period: 145, today: 12 });
    expect(d.total).toMatchObject({
      calls: 20,
      callsWithHits: 9,
      hits: 15,
      files: 4,
      incomplete: 1,
      byType: { email: 11, phone: 3, iban: 1 },
      today: { calls: 4, callsWithHits: 3, hits: 3, files: 0 },
    });
    // Fixed order: the precedence of the detection.
    expect(d.byType).toEqual([
      { type: 'email', hits: 11, calls: 9, todayHits: 3 },
      { type: 'iban', hits: 1, calls: 1, todayHits: 0 },
      { type: 'phone', hits: 3, calls: 2, todayHits: 0 },
    ]);
    expect(
      d.byApp.map((b: { key: string; label: string; hits: number }) => [b.key, b.label, b.hits])
    ).toEqual([
      ['4', 'Kundenakte', 10],
      ['', '', 5],
      ['7', 'Belege', 0],
    ]);
    expect(
      d.byKind.map((b: { key: string; hits: number; files: number }) => [b.key, b.hits, b.files])
    ).toEqual([
      ['chat', 10, 0],
      ['builder', 5, 0],
      ['extract', 0, 4],
    ]);
    expect(d.byConnection).toHaveLength(1);
    expect(d.byConnection[0]).toMatchObject({ key: 'openrouter', calls: 20, hits: 15 });
    expect(d.measureFailures).toBe(0);
  });

  it('liest nur untersuchte Zeilen — der Bestand vor der Messung zählt nicht als „ohne Treffer“', async () => {
    await request(app)
      .get('/api/admin/operations/ai-usage/pii')
      .set('Authorization', `Bearer ${token(true)}`);
    const sqls = queryMock.mock.calls.map(([sql]) => String(sql)).filter((s) => s.includes('pii_'));
    const auswertung = sqls.filter((s) => !s.includes('MIN(u.created_at)'));
    expect(auswertung.length).toBe(3);
    for (const s of auswertung) expect(s).toContain('u.pii_mode IS NOT NULL');
  });

  it('sagt, ob geschützt wird: nach der jüngsten Aktion, mit den Aufrufen je Aktion (ADR 0255)', async () => {
    const vorher = queryMock.getMockImplementation()!;
    queryMock.mockImplementation((sql: string, p?: unknown[]) => {
      if (sql.includes('GROUP BY u.pii_mode')) {
        return Promise.resolve({
          rows: [
            { mode: 'pseudonymize', calls: '15' },
            { mode: 'measure', calls: '5' },
            { mode: 'unbekannt', calls: '1' },
          ],
        });
      }
      if (sql.includes('MIN(u.created_at)')) {
        return Promise.resolve({
          rows: [{ period: '145', today: '12', since: null, last_mode: 'pseudonymize' }],
        });
      }
      return vorher(sql, p);
    });
    const res = await request(app)
      .get('/api/admin/operations/ai-usage/pii')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.body.data.mode).toBe('protect');
    expect(res.body.data.modes).toEqual({ pseudonymize: 15, measure: 5 });
  });
});
