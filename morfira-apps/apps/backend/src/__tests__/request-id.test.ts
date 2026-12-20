import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { resolveRequestId } from '../middleware/request-id.js';

// Mock DB pool before importing the app (createApp pulls in routes that touch the pool).
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const app = createApp();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('resolveRequestId (pure)', () => {
  it('mints a UUID when nothing usable is supplied', () => {
    expect(resolveRequestId(undefined)).toMatch(UUID_RE);
    expect(resolveRequestId(42)).toMatch(UUID_RE);
  });

  it('reuses a well-formed inbound id', () => {
    expect(resolveRequestId('req_abc-123.4')).toBe('req_abc-123.4');
  });

  it('rejects log-forging shapes (spaces, newlines, over-long) and mints instead', () => {
    expect(resolveRequestId('has space')).toMatch(UUID_RE);
    expect(resolveRequestId('a\nb')).toMatch(UUID_RE);
    expect(resolveRequestId('x'.repeat(65))).toMatch(UUID_RE);
  });
});

describe('requestId middleware (ADR 0061)', () => {
  it('sets X-Request-Id on every response and quotes it in the error body', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    const header = res.headers['x-request-id'];
    expect(header).toMatch(UUID_RE);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(res.body.requestId).toBe(header);
  });

  it('echoes a well-formed inbound X-Request-Id', async () => {
    const res = await request(app).get('/api/does-not-exist').set('X-Request-Id', 'client-supplied_1');
    expect(res.headers['x-request-id']).toBe('client-supplied_1');
    expect(res.body.requestId).toBe('client-supplied_1');
  });

  it('does not trust a malformed inbound X-Request-Id', async () => {
    const res = await request(app).get('/api/does-not-exist').set('X-Request-Id', 'bad id with spaces');
    expect(res.headers['x-request-id']).toMatch(UUID_RE);
    expect(res.headers['x-request-id']).not.toContain('bad id');
  });
});
