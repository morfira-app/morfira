import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { writeVersionSnapshot } = await import('../services/config-versioning.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

/** Transaction client stub: routes queries by SQL text, records the call order. */
const clientCalls: Array<{ text: string; values?: unknown[] }> = [];
async function baseClientImpl(text: string, values?: unknown[]) {
  clientCalls.push({ text, ...(values ? { values } : {}) });
  // Conflict protection (option 1): the action save locks + first reads the updated_at state.
  if (text.startsWith('SELECT updated_at FROM app.application_action')) {
    return { rows: [{ updated_at: new Date('2026-01-01T00:00:00.000Z') }], rowCount: 1 };
  }
  if (text.startsWith('UPDATE app.application_action')) {
    return {
      rows: [
        {
          id: 5,
          app_id: 7,
          name: 'A',
          description: null,
          config: { nodes: [], edges: [] },
          is_active: true,
        },
      ],
      rowCount: 1,
    };
  }
  if (text.startsWith('UPDATE app.workflow')) {
    return {
      rows: [
        {
          id: 9,
          name: 'W',
          description: null,
          trigger_type: 'cron',
          trigger_config: { intervalSeconds: 60 },
          config: { nodes: [], edges: [] },
          is_active: true,
        },
      ],
      rowCount: 1,
    };
  }
  if (text.includes('COALESCE(MAX(version)')) return { rows: [{ n: 3 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}
const clientQueryMock = vi.fn(baseClientImpl);
const releaseMock = vi.fn();

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQueryMock.mockClear().mockImplementation(baseClientImpl);
  clientCalls.length = 0;
  releaseMock.mockClear();
  connectMock.mockResolvedValue({ query: clientQueryMock, release: releaseMock });
});

describe('writeVersionSnapshot (G4 service)', () => {
  it('starts at version 1 when the object has no versions yet', async () => {
    const db = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // MAX query → empty
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }), // INSERT
    };
    const v = await writeVersionSnapshot(db as never, 'action', 1, { name: 'x' }, 'admin');
    expect(v).toBe(1);
    expect(db.query.mock.calls[1]![0]).toContain('INSERT INTO app.application_action_version');
  });
});

describe('PUT save writes exactly one snapshot in the same transaction (G4 acceptance)', () => {
  it('action PUT → BEGIN … UPDATE … version INSERT … COMMIT', async () => {
    const res = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'A' });

    expect(res.status).toBe(200);
    expect(res.body.data.version).toBe(3);

    const texts = clientCalls.map((c) => c.text);
    const versionInserts = texts.filter((t) =>
      t.includes('INSERT INTO app.application_action_version')
    );
    expect(versionInserts).toHaveLength(1);
    expect(texts.indexOf('BEGIN')).toBeLessThan(
      texts.findIndex((t) => t.includes('application_action_version'))
    );
    expect(texts.findIndex((t) => t.includes('application_action_version'))).toBeLessThan(
      texts.indexOf('COMMIT')
    );
  });

  it('workflow PUT snapshot carries trigger config (triggerType/triggerConfig)', async () => {
    const res = await request(app)
      .put('/api/admin/workflows/9')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'W' });

    expect(res.status).toBe(200);
    const insert = clientCalls.find((c) => c.text.includes('INSERT INTO app.workflow_version'));
    expect(insert).toBeDefined();
    const snapshot = JSON.parse(insert!.values![2] as string) as Record<string, unknown>;
    expect(snapshot['triggerType']).toBe('cron');
    expect(snapshot['triggerConfig']).toEqual({ intervalSeconds: 60 });
  });

  describe('workflow PUT mit wartenden Läufen (ADR 0309)', () => {
    const vorher = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        { id: 'freigabe', type: 'approval', position: { x: 0, y: 0 }, message: 'x' },
        { id: 'nachher', type: 'set_variable', position: { x: 0, y: 0 }, key: 'k', value: 'v' },
      ],
      edges: [
        { id: 'a', source: 'start', target: 'freigabe', sourceHandle: 'out' },
        { id: 'b', source: 'freigabe', target: 'nachher', sourceHandle: 'approved' },
      ],
    };
    const ohneFreigabe = {
      nodes: [vorher.nodes[0], vorher.nodes[2]],
      edges: [{ id: 'a', source: 'start', target: 'nachher', sourceHandle: 'out' }],
    };
    beforeEach(() => {
      clientQueryMock.mockImplementation((async (text: string, values?: unknown[]) => {
        if (text.startsWith('SELECT config FROM app.workflow WHERE id = $1 FOR UPDATE')) {
          clientCalls.push({ text });
          return { rows: [{ config: vorher }], rowCount: 1 };
        }
        if (text.includes('FROM app.workflow_run') && text.includes("status = 'waiting'")) {
          clientCalls.push({ text });
          return {
            rows: [
              { id: 41, resume_state: { pausedNodeId: 'freigabe', pausedNodeType: 'approval' } },
            ],
            rowCount: 1,
          };
        }
        if (text.startsWith('UPDATE app.workflow_run SET status = $2')) {
          clientCalls.push({ text, ...(values ? { values } : {}) });
          return { rows: [], rowCount: 1 };
        }
        return baseClientImpl(text, values);
      }) as typeof baseClientImpl);
    });

    it('fragt nach (409 mit der Liste), statt den Wartepunkt still zu entfernen', async () => {
      const res = await request(app)
        .put('/api/admin/workflows/9')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ config: ohneFreigabe });

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'WAITING_RUNS_AFFECTED',
        details: { runs: [{ runId: 41, nodeId: 'freigabe', grund: 'entfernt' }] },
      });
      const texts = clientCalls.map((c) => c.text);
      expect(texts.some((t) => t.startsWith('UPDATE app.workflow SET'))).toBe(false);
      expect(texts).toContain('ROLLBACK');
    });

    it('bricht nach Bestätigung genau diese Läufe ab und speichert', async () => {
      const res = await request(app)
        .put('/api/admin/workflows/9')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ config: ohneFreigabe, abortWaitingRuns: true });

      expect(res.status).toBe(200);
      expect(res.body.data.abortedRuns).toEqual([41]);
      const abbruch = clientCalls.find((c) =>
        c.text.startsWith('UPDATE app.workflow_run SET status = $2')
      );
      expect(abbruch?.values?.slice(0, 2)).toEqual([41, 'aborted']);
      const texts = clientCalls.map((c) => c.text);
      expect(texts.indexOf(abbruch!.text)).toBeLessThan(texts.indexOf('COMMIT'));
    });
  });

  it('rolls the save back when the snapshot insert fails (transactional)', async () => {
    // Let the version INSERT blow up after the UPDATE succeeded.
    clientQueryMock.mockImplementation(async (text: string, values?: unknown[]) => {
      if (text.includes('INSERT INTO app.application_action_version')) {
        clientCalls.push({ text });
        throw new Error('disk full');
      }
      return baseClientImpl(text, values);
    });

    const res = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'A' });

    expect(res.status).toBe(500);
    expect(clientCalls.map((c) => c.text)).toContain('ROLLBACK');
    expect(clientCalls.map((c) => c.text)).not.toContain('COMMIT');
  });
});

describe('restore endpoint (G4 acceptance)', () => {
  it('restores an action snapshot transactionally and records a new version + audit', async () => {
    // pool.query #1: getVersion → snapshot row; later calls: audit insert (fire-and-forget)
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM app.application_action_version')) {
        return {
          rows: [
            {
              id: 1,
              version: 2,
              snapshot: {
                name: 'Old',
                description: 'd',
                config: { nodes: [], edges: [] },
                isActive: true,
              },
              created_by: 'admin',
              created_at: new Date(),
              comment: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post('/api/admin/actions/5/versions/2/restore')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ restoredFrom: 2, newVersion: 3 });

    const update = clientCalls.find((c) => c.text.startsWith('UPDATE app.application_action'));
    // Whoever restores the version vouches for it (ADR 0420, E8).
    expect(update!.values).toEqual([
      'Old',
      'd',
      JSON.stringify({ nodes: [], edges: [] }),
      true,
      5,
      'admin',
      // "eingeschaltet von" (switched on by), if the version switches it on (ADR 0448).
      expect.stringContaining('"art":"mensch"'),
    ]);
    const texts = clientCalls.map((c) => c.text);
    expect(texts).toContain('COMMIT');
    expect(
      texts.filter((t) => t.includes('INSERT INTO app.application_action_version'))
    ).toHaveLength(1);
  });

  it('404s when the requested version does not exist', async () => {
    const res = await request(app)
      .post('/api/admin/actions/5/versions/99/restore')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(404);
  });
});

describe('app variables versioning (G4 follow-up)', () => {
  it('PUT variables writes exactly one variable snapshot in the same transaction', async () => {
    const res = await request(app)
      .put('/api/admin/apps/7/variables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ variables: [{ key: 'GREETING', value: 'hi' }] });

    expect(res.status).toBe(200);
    const texts = clientCalls.map((c) => c.text);
    const snapInserts = texts.filter((t) =>
      t.includes('INSERT INTO app.application_variable_version')
    );
    expect(snapInserts).toHaveLength(1);
    // Snapshot sits between BEGIN and COMMIT
    expect(texts.indexOf('BEGIN')).toBeLessThan(
      texts.findIndex((t) => t.includes('application_variable_version'))
    );
    expect(texts.findIndex((t) => t.includes('application_variable_version'))).toBeLessThan(
      texts.indexOf('COMMIT')
    );
    // Snapshot payload carries the full variable set
    const insert = clientCalls.find((c) =>
      c.text.includes('INSERT INTO app.application_variable_version')
    );
    const snapshot = JSON.parse(insert!.values![2] as string) as { variables: unknown[] };
    expect(snapshot.variables).toEqual([{ key: 'GREETING', value: 'hi' }]);
  });

  it('restore re-applies a former variable set transactionally + writes a new snapshot', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.includes('FROM app.application_variable_version')) {
        return {
          rows: [
            {
              id: 1,
              version: 2,
              snapshot: { variables: [{ key: 'OLD', value: '1', description: 'd' }] },
              created_by: 'admin',
              created_at: new Date(),
              comment: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post('/api/admin/apps/7/variables/versions/2/restore')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ restoredFrom: 2, newVersion: 3 });
    const texts = clientCalls.map((c) => c.text);
    expect(texts).toContain('COMMIT');
    const varInsert = clientCalls.find(
      (c) =>
        c.text.includes('INSERT INTO app.application_variable ') && !c.text.includes('_version')
    );
    expect(varInsert!.values).toEqual([7, 'OLD', '1', 'd', 0, 'admin']);
  });
});
