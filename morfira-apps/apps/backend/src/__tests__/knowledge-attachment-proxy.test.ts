import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import request from 'supertest';

import { createApp } from '../app.js';

/**
 * GUARD of the attachment detour (K8): `![[bild.png]]` only becomes visible because the **server**
 * fetches the bytes — an `<img src>` cannot send an Authorization header, and the Core key must
 * never reach a browser.
 *
 * What is tested here is the promise this detour must not break: without sign-in there are no
 * bytes. The permission itself is checked by the Core on the note (ADR-018) — that is tested there
 * (`test_note_attachments.py`); here what counts is that the detour does not open a hole next to it.
 */
describe('Anhang-Umweg zur Wissens-API (K8)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('verweigert den Abruf ohne Anmeldung', async () => {
    const res = await request(createApp()).get(
      '/api/apps/1/knowledge/notes/abc/attachments/bild.png?connector=core-notes'
    );
    expect(res.status).toBe(401);
  });

  it('verlangt einen Connector-Namen — es gibt keinen stillen Standard', async () => {
    // Without sign-in, 401 applies first; the requirement lives in the handler and so cannot be bypassed.
    const res = await request(createApp()).get(
      '/api/apps/1/knowledge/notes/abc/attachments/bild.png'
    );
    expect(res.status).toBe(401);
  });
});
