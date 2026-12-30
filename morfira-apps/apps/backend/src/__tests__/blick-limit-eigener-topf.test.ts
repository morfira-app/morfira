import { describe, it, expect } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { BLICK_JE_MINUTE, appsLimiter } from '../middleware/rate-limit.js';
import { signToken } from '../middleware/auth.js';

/**
 * BA20 — the "Blick" (look) service loads the SPA from **one** address. Two acceptance checks at
 * once used up the 120 per minute of that address, and the look photographed error pages (429 on
 * `/api/apps`, the page, the counter). Its token carries `blick: true`; the limiter trusts the claim
 * only after checking the signature and then counts per person in a budget of its own.
 */
const person = {
  userId: 7,
  username: 'blick-probe',
  displayName: 'Blick Probe',
  domain: 'konten',
  roles: [],
  isAdmin: false,
  isSuperAdmin: false,
};

function app() {
  const a = express();
  a.use('/api/apps', appsLimiter(), (_req, res) => {
    res.json({ ok: true });
  });
  return a;
}

async function abrufe(a: express.Express, n: number, token?: string): Promise<number[]> {
  const status: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = request(a).get('/api/apps');
    status.push((await (token ? r.set('Authorization', `Bearer ${token}`) : r)).status);
  }
  return status;
}

describe('Blick: eigener Topf je Person (BA20)', () => {
  it('ein normales Token teilt den Topf der Adresse — nach 120 kommt 429', async () => {
    const a = app();
    const token = signToken(person, 120);
    const status = await abrufe(a, 121, token);
    expect(status.slice(0, 120)).not.toContain(429);
    expect(status.at(-1)).toBe(429);
  });

  it('das Blick-Token zählt nicht gegen die Adresse — ein normaler Aufruf geht weiter', async () => {
    const a = app();
    const blick = signToken({ ...person, blick: true }, 120);
    // Far over the address's 120 — the look counts in its own budget.
    expect(await abrufe(a, 200, blick)).not.toContain(429);
    // The address's budget is untouched: a normal request from the same address still works …
    const normal = signToken({ ...person, username: 'jemand' }, 120);
    expect(await abrufe(a, 1, normal)).toEqual([200]);
    // … and the look's own budget has its limit too.
    const rest = await abrufe(a, BLICK_JE_MINUTE - 200 + 1, blick);
    expect(rest.slice(0, -1)).not.toContain(429);
    expect(rest.at(-1)).toBe(429);
  });

  it('ein gefälschtes Token mit dem Blick-Anspruch zählt nach Adresse', async () => {
    const a = app();
    const falsch = jwt.sign({ ...person, blick: true }, 'nicht-das-geheimnis', {
      algorithm: 'HS256',
      expiresIn: 120,
    });
    const status = await abrufe(a, 121, falsch);
    expect(status.at(-1)).toBe(429);
    // Unsigned ("alg: none") is no way around it either.
    const ohne = jwt.sign({ ...person, blick: true }, '', { algorithm: 'none' });
    expect(await abrufe(a, 1, ohne)).toEqual([429]);
  });

  it('der Anspruch öffnet nichts: requireAuth lässt ihn liegen, Rechte bleiben die der Person', async () => {
    const { requireAuth } = await import('../middleware/auth.js');
    const a = express();
    a.get('/api/apps/probe', requireAuth, (req, res) => {
      res.json({ isAdmin: req.auth!.isAdmin, roles: req.auth!.roles });
    });
    const blick = signToken({ ...person, blick: true }, 120);
    const r = await request(a).get('/api/apps/probe').set('Authorization', `Bearer ${blick}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ isAdmin: false, roles: [] });
  });
});
