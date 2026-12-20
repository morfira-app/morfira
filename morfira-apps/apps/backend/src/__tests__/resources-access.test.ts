import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/resource-storage.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/resource-storage.js')>();
  return { ...actual, readResource: vi.fn().mockResolvedValue(Buffer.from('BYTES')) };
});

import request from 'supertest';

import { createApp } from '../app.js';
import { pool } from '../db/pool.js';
import { resourceUrl } from '../services/resource-storage.js';

/**
 * GUARD for audit finding **S-03**: uploaded documents were retrievable anonymously via a
 * **sequential** id (`/api/resources/1/1`, `/1/2`, …). The same table holds
 * end-user uploads — scanned invoices of the OCR chain. An anonymous attacker could
 * enumerate them.
 *
 * Both are checked, because only together do they make the fix: the enumerable address is closed, the
 * unguessable path is open (an `<img src>` cannot send an Authorization header).
 */
const STORED = '7f1c0e5a-2b3d-4c5e-8a9b-0d1e2f3a4b5c.png';
const ROW = { stored_name: STORED, mime_type: 'image/png', filename: 'scan.png' };

describe('Ressourcen-Abruf (S-03)', () => {
  beforeEach(() => {
    vi.mocked(pool.query).mockReset();
    vi.mocked(pool.query).mockResolvedValue({ rows: [ROW], rowCount: 1 } as never);
  });

  it('verweigert die abzählbare id-Adresse ohne Anmeldung', async () => {
    const res = await request(createApp()).get('/api/resources/1/1');
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('BYTES');
  });

  it('verweigert auch das Durchzählen fremder Apps ohne Anmeldung', async () => {
    for (const path of ['/api/resources/1/2', '/api/resources/2/1', '/api/resources/99/17']) {
      expect((await request(createApp()).get(path)).status).toBe(401);
    }
  });

  it('liefert Bytes über den unerratbaren Ablagenamen — ohne Anmeldung', async () => {
    // The path that `<img src>` needs: no header possible, but 122 bits of entropy in the path.
    const res = await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    // Binary Content-Type ⇒ supertest puts the bytes in `body` (Buffer), not in `text`.
    expect(Buffer.from(res.body as Buffer).toString()).toBe('BYTES');
  });

  it('setzt Cache-Control auf private — die Adresse ist der Schlüssel', async () => {
    const res = await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    expect(res.headers['cache-control']).toContain('private');
    expect(res.headers['cache-control']).not.toContain('public');
  });

  it('sucht den Ablagenamen immer app-gebunden', async () => {
    await request(createApp()).get(`/api/resources/42/by-name/${STORED}`);
    const call = vi.mocked(pool.query).mock.calls[0] as unknown as [string, unknown[]];
    expect(call[1]).toEqual([STORED, 42]);
  });

  it('weist einen Pfadanteil im Ablagenamen ab, statt ihn zu bereinigen', async () => {
    // `..%2F` reaches the handler as `../` — a traversal attempt is not a storage name.
    const res = await request(createApp()).get('/api/resources/1/by-name/..%2F..%2Fetc%2Fpasswd');
    expect(res.status).toBe(400);
  });

  it('antwortet 404 für einen unbekannten Ablagenamen', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
    const res = await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    expect(res.status).toBe(404);
  });

  it('bildet die ausgelieferte Adresse über den Ablagenamen, nicht über die id', () => {
    // Guard against a relapse: as soon as a number is back here, the enumeration is back.
    const url = resourceUrl(3, STORED);
    expect(url).toBe(`/api/resources/3/by-name/${STORED}`);
    expect(url).not.toMatch(/\/api\/resources\/3\/\d+$/);
  });
});
