import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { fetchHttpConnectorBytes } = vi.hoisted(() => ({ fetchHttpConnectorBytes: vi.fn() }));
vi.mock('../services/http-connectors/service.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/http-connectors/service.js')>();
  return { ...mod, fetchHttpConnectorBytes };
});

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { checkImagePath, isImageMime } from '../services/http-connectors/image-path.js';

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'A',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

/**
 * ADR 0118 — this is where an image detour would turn into an open proxy. The path check is the
 * place where that is decided; it is pure so that it can be tested in isolation.
 */
describe('checkImagePath', () => {
  it('lässt einen gewöhnlichen Bildpfad durch', () => {
    expect(checkImagePath('/t/p/w500/abc123.jpg').ok).toBe(true);
    expect(checkImagePath('bilder/plakat_2-1.png').ok).toBe(true);
  });

  it('lehnt eine absolute Adresse ab — sie würde die Connector-Basis ersetzen', () => {
    // `joinUrl` replaces the base when given an absolute address; that is exactly what must not happen here.
    expect(checkImagePath('https://boese.tld/x.jpg').ok).toBe(false);
    expect(checkImagePath('http://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(checkImagePath('file:///etc/passwd').ok).toBe(false);
  });

  it('lehnt eine schema-relative Adresse ab', () => {
    expect(checkImagePath('//boese.tld/x.jpg').ok).toBe(false);
  });

  it('lehnt Ausbrechen aus der Basis ab', () => {
    expect(checkImagePath('/t/p/../../admin/keys').ok).toBe(false);
    expect(checkImagePath('..%2f..%2fadmin').ok).toBe(false); // `%` is not allowed anyway
  });

  it('lehnt Query und Fragment ab — ein Parameter aus fremder Hand neben einer Auth', () => {
    expect(checkImagePath('/x.jpg?api_key=gekapert').ok).toBe(false);
    expect(checkImagePath('/x.jpg#frag').ok).toBe(false);
  });

  it('lehnt Leeres und Überlanges ab', () => {
    expect(checkImagePath('').ok).toBe(false);
    expect(checkImagePath('   ').ok).toBe(false);
    expect(checkImagePath(undefined).ok).toBe(false);
    expect(checkImagePath('/' + 'a'.repeat(600)).ok).toBe(false);
  });
});

describe('isImageMime', () => {
  it('nur Bilder', () => {
    expect(isImageMime('image/jpeg')).toBe(true);
    expect(isImageMime('image/png; charset=binary')).toBe(true);
    expect(isImageMime('application/json')).toBe(false);
    expect(isImageMime('text/html')).toBe(false);
  });

  it('SVG bleibt draußen — es kann Skripte tragen', () => {
    expect(isImageMime('image/svg+xml')).toBe(false);
  });
});

describe('GET /api/apps/:appId/images/:connectorId', () => {
  beforeEach(() => fetchHttpConnectorBytes.mockReset());

  const pfad = (p: string) => `/api/apps/1/images/7?path=${encodeURIComponent(p)}`;

  it('verlangt eine Anmeldung', async () => {
    expect((await request(app).get(pfad('/a.jpg'))).status).toBe(401);
  });

  it('liefert die Bytes mit ihrem Typ und privatem Cache', async () => {
    fetchHttpConnectorBytes.mockResolvedValue({
      bytes: Buffer.from([0xff, 0xd8, 0xff]),
      mimeType: 'image/jpeg',
    });
    const res = await request(app)
      .get(pfad('/t/p/w500/abc.jpg'))
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/jpeg');
    expect(res.headers['cache-control']).toContain('private');
    expect(fetchHttpConnectorBytes).toHaveBeenCalledWith(1, 7, '/t/p/w500/abc.jpg');
  });

  it('weist eine absolute Adresse ab, ohne sie abzurufen', async () => {
    const res = await request(app)
      .get(pfad('https://boese.tld/x.jpg'))
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(fetchHttpConnectorBytes).not.toHaveBeenCalled();
  });

  it('liefert nichts aus, was kein Bild ist', async () => {
    fetchHttpConnectorBytes.mockResolvedValue({
      bytes: Buffer.from('{"geheim":1}'),
      mimeType: 'application/json',
    });
    const res = await request(app).get(pfad('/x.json')).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(415);
  });
});
