import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
const runActionMock = vi.fn();
const emitMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));
vi.mock('../services/workflows/event-bus.js', () => ({ emitWorkflowEvent: emitMock }));

const { createApp } = await import('../app.js');
const app = createApp();

beforeEach(() => {
  queryMock.mockReset();
  runActionMock.mockReset();
  emitMock.mockReset();
});

describe('POST /api/hooks/:token', () => {
  it('runs the action mapped to the token, passing the JSON body as vars', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 5, app_id: 1 }], rowCount: 1 });
    runActionMock.mockResolvedValue({
      runId: 42,
      status: 'success',
      vars: {},
      events: [],
      artifacts: [],
    });

    const res = await request(app).post('/api/hooks/secret-token').send({ x: 1 });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ runId: 42, status: 'success' });
    expect(runActionMock).toHaveBeenCalledWith(
      1,
      5,
      expect.objectContaining({
        username: 'webhook',
        input: { vars: { x: 1 } },
      })
    );
    // Idee 8: the inbound webhook emits a distinct workflow event — since ADR 0441 with the body
    // (for workflows, not for the event log) and the content type.
    expect(emitMock).toHaveBeenCalledWith(
      'webhook:received',
      {
        appId: 1,
        actionId: 5,
        bodyVerified: false,
        body: { x: 1 },
        bodyBytes: 7,
        headers: { 'content-type': 'application/json' },
      },
      { unprotokolliert: ['body'] }
    );
  });

  it('returns 404 for an unknown token', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await request(app).post('/api/hooks/nope').send({});
    expect(res.status).toBe(404);
    expect(runActionMock).not.toHaveBeenCalled();
    expect(emitMock).not.toHaveBeenCalled();
  });

  it('returns 502 when the run fails', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 5, app_id: 1 }], rowCount: 1 });
    runActionMock.mockResolvedValue({
      runId: 7,
      status: 'error',
      vars: {},
      events: [],
      artifacts: [],
      error: 'boom',
    });

    const res = await request(app).post('/api/hooks/secret-token').send({});
    expect(res.status).toBe(502);
    expect(res.body.data).toMatchObject({ status: 'error', error: 'boom' });
  });
});
