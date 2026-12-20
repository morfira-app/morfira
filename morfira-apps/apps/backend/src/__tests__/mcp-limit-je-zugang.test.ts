import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0421: `/mcp` throttles **per account**, not per address (spike V2, finding B2).
 *
 * Before, a limit of 30 per minute and address counted: three short agent sessions were enough, and
 * behind a company's NAT one agent locked the others out. Checked through the real chain in
 * `createApp()`: one account has its own budget, a second one from the same address has its own;
 * only with `MCP_JE_ZUGANG` does the throttle apply to **this** account. The requests carry unknown
 * tokens and end at the route with 401; the throttle sits in front of it and counts them anyway.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { MCP_JE_ZUGANG, MCP_JE_ADRESSE } = await import('../middleware/rate-limit.js');

const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };

async function sende(app: ReturnType<typeof createApp>, token: string, n: number) {
  const status: number[] = [];
  for (let i = 0; i < n; i++) {
    const res = await request(app).post('/mcp').set('Authorization', `Bearer ${token}`).send(ping);
    status.push(res.status);
  }
  return status;
}

describe('MCP-Drossel je Zugang (ADR 0421)', () => {
  it('ein Zugang hat sein eigenes Budget — ein zweiter von derselben Adresse auch', async () => {
    const app = createApp();
    // More than the old limit of 30 per address, for two accounts in a row.
    expect(await sende(app, 'zugang-a', 40)).not.toContain(429);
    expect(await sende(app, 'zugang-b', 40)).not.toContain(429);
    // Only beyond the budget of **this** account does the throttle apply.
    const rest = await sende(app, 'zugang-a', MCP_JE_ZUGANG - 40 + 1);
    expect(rest.at(-1)).toBe(429);
    expect(rest.slice(0, -1)).not.toContain(429);
  });

  it('die äußere Grenze je Adresse liegt über dem Budget eines Zugangs', () => {
    expect(MCP_JE_ADRESSE).toBeGreaterThan(MCP_JE_ZUGANG * 2);
  });
});
