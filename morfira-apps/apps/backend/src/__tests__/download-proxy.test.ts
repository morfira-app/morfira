import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * A file from a third-party service, as a download (A2).
 *
 * Core's CSV routes require the admin key in the request header. An `<a href>` cannot send a
 * header, and the key must not live in the browser either — it is kept server-side as a secret.
 * That made every export from a bundle app impossible, even though the counterpart offers it.
 *
 * The image proxy next to it protects itself by serving **only images**. That is not possible
 * here — the protection is that the response is **always an attachment** and the browser never
 * renders it. The first three tests check exactly that.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const holen = vi.fn();
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchHttpConnectorBytes: holen,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { dateinameFuerDownload } = await import('../services/http-connectors/image-path.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

const CSV = Buffer.from('id,status\n1,ok\n', 'utf8');
const ruf = (query: string) =>
  request(app).get(`/api/apps/3/downloads/9?${query}`).set('Authorization', `Bearer ${token}`);

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  holen.mockReset().mockResolvedValue({ bytes: CSV, mimeType: 'text/csv' });
});

describe('GET …/downloads/:connectorId', () => {
  it('verlangt eine Anmeldung', async () => {
    expect((await request(app).get('/api/apps/3/downloads/9?path=/x.csv')).status).toBe(401);
  });

  it('liefert die Bytes — immer als Anhang, nie zum Rendern', async () => {
    const res = await ruf('path=/api/v1/admin/runs.csv');
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body).equals(CSV)).toBe(true);
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('übernimmt den Content-Type der Gegenstelle NICHT', async () => {
    // A `text/html` from there would have nothing to gain but a lot to lose: rendered in this
    // application's origin, foreign markup would run with our rights.
    holen.mockResolvedValue({ bytes: Buffer.from('<script>alert(1)</script>'), mimeType: 'text/html' });
    const res = await ruf('path=/fremd.html');
    expect(res.headers['content-type']).toMatch(/application\/octet-stream/);
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
  });

  it('lässt keine absolute Adresse und kein `..` durch', async () => {
    expect((await ruf('path=https://fremder.example/geheim')).status).toBe(400);
    expect((await ruf('path=/a/../../etc/passwd')).status).toBe(400);
    expect(holen, 'die Gegenstelle wird gar nicht erst gefragt').not.toHaveBeenCalled();
  });

  it('nennt den Dateinamen aus der Anfrage, bereinigt', async () => {
    const res = await ruf('path=/x.csv&filename=' + encodeURIComponent('Läufe 2026.csv'));
    expect(res.headers['content-disposition']).toBe('attachment; filename="Laufe 2026.csv"');
  });
});

describe('dateinameFuerDownload', () => {
  it('wehrt eine Header-Injektion ab', () => {
    // The name ends up in `Content-Disposition`. A line break in it would be a second header.
    const name = dateinameFuerDownload('böse"\r\nSet-Cookie: a=b', '/x.csv');
    expect(name).not.toContain('\r');
    expect(name).not.toContain('\n');
    expect(name).not.toContain('"');
  });

  it('nimmt das letzte Pfadstück, wenn nichts vorgeschlagen wird', () => {
    expect(dateinameFuerDownload('', '/api/v1/admin/runs.csv')).toBe('runs.csv');
  });

  it('fällt auf `download` zurück, statt einen leeren Namen zu senden', () => {
    expect(dateinameFuerDownload('', '/')).toBe('download');
    expect(dateinameFuerDownload('...', '/')).toBe('download');
  });

  it('erzeugt keine versteckte Datei und kein `..`', () => {
    expect(dateinameFuerDownload('../../etc/passwd', '/x')).toBe('.._.._etc_passwd'.replace(/^\.+/, ''));
    expect(dateinameFuerDownload('.bashrc', '/x')).toBe('bashrc');
  });
});
