import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { appsLimiter } from '../middleware/rate-limit.js';

/**
 * ADR 0388 — reloading page data and the app shell have separate budgets. A page in
 * a reload loop used up the shared 120 requests per minute in one second; after that
 * `/api/apps` also returned 429, and no app loaded anymore (demo finding A5).
 */
function app() {
  const a = express();
  a.use('/api/apps', appsLimiter(), (_req, res) => {
    res.json({ ok: true });
  });
  return a;
}

describe('/api/apps: zwei Töpfe', () => {
  it('ein Nachlade-Sturm erschöpft nur das Nachladen, nicht die Shell', async () => {
    const a = app();
    let letzter = 0;
    for (let i = 0; i < 121; i++) {
      letzter = (await request(a).post('/api/apps/459/pages/3515/resolve')).status;
    }
    expect(letzter).toBe(429);
    expect((await request(a).get('/api/apps')).status).toBe(200);
    expect((await request(a).get('/api/apps/459/pages/3515')).status).toBe(200);
  });

  it('die Shell hat weiter ihre eigene Grenze', async () => {
    const a = app();
    let letzter = 0;
    for (let i = 0; i < 121; i++) letzter = (await request(a).get('/api/apps')).status;
    expect(letzter).toBe(429);
  });
});
