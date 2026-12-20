import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock DB pool before importing app
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// Only `isAiConfigured` is observed — the rest of the LLM facade stays real.
// `vi.hoisted`, because the mock factory runs at the static `createApp` import (hoisting).
const { isAiConfiguredMock } = vi.hoisted(() => ({ isAiConfiguredMock: vi.fn() }));
vi.mock('../services/ai/llm-client.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/ai/llm-client.js')>();
  return { ...mod, isAiConfigured: isAiConfiguredMock };
});

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';

const app = createApp();

const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  isAiConfiguredMock.mockReset();
  isAiConfiguredMock.mockResolvedValue(false);
});

// The configuration check MUST pass the app scope on: an app whose only
// LLM connection is app-owned (migration 108) was otherwise considered “not configured” and the UI
// blocked the chat, although `resolveLlm(appId)` would have found the connection.
describe('AI agent status/chat pass the app scope to isAiConfigured', () => {
  it('GET /ai-agent/status forwards ?appId= as scope', async () => {
    const res = await request(app)
      .get('/api/admin/ai-agent/status?appId=7')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ configured: false });
    expect(isAiConfiguredMock).toHaveBeenCalledWith({ appId: 7 });
  });

  it('GET /ai-agent/status without appId asks the global scope', async () => {
    const res = await request(app)
      .get('/api/admin/ai-agent/status')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(isAiConfiguredMock).toHaveBeenCalledWith({});
  });

  it('POST /ai-agent/chat checks configuration in the scope of the requested app', async () => {
    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appId: 5, messages: [{ role: 'user', content: 'hi' }] });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AI_NOT_CONFIGURED');
    expect(isAiConfiguredMock).toHaveBeenCalledWith({ appId: 5 });
  });
});
