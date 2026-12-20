import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0184: **A secret in the path ends up in no log.**
 *
 * Since ADR 0179 the webhook token lives in the database only as a hash. But if a webhook run
 * aborted with an unexpected error, the error handler wrote the raw path
 * `/api/hooks/<token>` into the log line and into the error buffer `diagnostic_error` — and thus into
 * every backup. The same applied to the capability address of a resource
 * (`/api/resources/<app>/by-name/<ablagename>`, audit S-03).
 *
 * This is checked on the **real** logger (same configuration, only into a captured stream) and on the
 * write call of the error buffer: the token is in no line, ordinary paths stay
 * readable.
 */

const zeilen = vi.hoisted(() => [] as string[]);
vi.mock('../logger.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../logger.js')>();
  return {
    ...echt,
    logger: echt.createLogger('info', {
      write: (zeile: string) => {
        zeilen.push(zeile);
      },
    }),
  };
});

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { maskLogFields } = await import('../logger.js');

const app = createApp();

/** 48 hex characters like a real token (`newWebhookToken`) — slips through every redaction pattern. */
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718';
const ABLAGENAME = '3f0c9a2e-7d41-4b8e-9c55-1a2b3c4d5e6f.pdf';

/** What should be written to the error buffer — the parameters of the INSERT calls. */
function pufferZeilen(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => /INSERT INTO app\.diagnostic_error/.test(String(sql)))
    .map(([, params]) => params as unknown[]);
}

/** Everything the request left behind: log lines and buffer entries as text. */
function spuren(): string {
  return [...zeilen, ...pufferZeilen().map((p) => JSON.stringify(p))].join('\n');
}

/** The `finish` callback of the request log runs after sending — spin the loop once. */
const nachlaufen = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  zeilen.length = 0;
  queryMock.mockReset().mockImplementation((sql: string) => {
    const s = String(sql);
    // The unexpected error in question: it even quotes the address, as drivers do.
    if (/webhook_token_hash/.test(s)) {
      return Promise.reject(new Error(`Verbindung verloren bei /api/hooks/${TOKEN}`));
    }
    if (/FROM app\.application_resource/.test(s)) {
      return Promise.reject(new Error('Verbindung verloren'));
    }
    if (/FROM app\.application\b/.test(s)) return Promise.reject(new Error('Verbindung verloren'));
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('Webhook-Lauf mit 500: der Token bleibt aus Log und Fehlerpuffer', () => {
  it('weder Log-Zeile noch Puffer-Eintrag enthalten den Token', async () => {
    const res = await request(app).post(`/api/hooks/${TOKEN}`).send({ x: 1 });
    await nachlaufen();

    expect(res.status).toBe(500);
    expect(zeilen.length).toBeGreaterThan(0);
    expect(pufferZeilen()).toHaveLength(1);
    expect(spuren()).not.toContain(TOKEN);
  });

  it('die Route steht als Muster da — der Fehler bleibt auffindbar', async () => {
    await request(app).post(`/api/hooks/${TOKEN}`).send({});
    await nachlaufen();

    const fehler = zeilen.map((z) => JSON.parse(z) as Record<string, unknown>);
    const unbehandelt = fehler.find((z) => z['msg'] === 'unhandled error');
    expect(unbehandelt?.['route']).toBe('/api/hooks/:token');
    // The error's message stays readable, only the address in it is masked.
    const err = unbehandelt?.['err'] as { message?: string } | undefined;
    expect(err?.message).toBe('Verbindung verloren bei /api/hooks/:token');
    // Buffer: column `route` is the fifth parameter.
    expect(pufferZeilen()[0]?.[4]).toBe('/api/hooks/:token');
  });

  it('auch ein Aufruf, der keine Route trifft (GET statt POST), schreibt den Token nicht', async () => {
    const res = await request(app).get(`/api/hooks/${TOKEN}`);
    await nachlaufen();

    expect(res.status).toBe(404);
    expect(zeilen.length).toBeGreaterThan(0);
    expect(spuren()).not.toContain(TOKEN);
  });
});

describe('Capability-Adresse einer Ressource: der Ablagename bleibt draußen', () => {
  it('ein 500er auf /by-name/ hinterlässt den Namen nirgends', async () => {
    const res = await request(app).get(`/api/resources/4/by-name/${ABLAGENAME}`);
    await nachlaufen();

    expect(res.status).toBe(500);
    expect(spuren()).not.toContain(ABLAGENAME);
    expect(pufferZeilen()[0]?.[4]).toBe('/api/resources/4/by-name/:storedName');
  });
});

describe('Gewöhnliche Pfade bleiben lesbar', () => {
  it('ein 500er auf einer öffentlichen Route nennt den konkreten Pfad', async () => {
    const res = await request(app).get('/api/public/apps/7');
    await nachlaufen();

    expect(res.status).toBe(500);
    expect(pufferZeilen()[0]?.[4]).toBe('/api/public/apps/7');
    const fehler = zeilen.map((z) => JSON.parse(z) as Record<string, unknown>);
    expect(fehler.find((z) => z['msg'] === 'unhandled error')?.['route']).toBe(
      '/api/public/apps/7'
    );
  });

  it('der Logger lässt Felder ohne Geheimnis unverändert', () => {
    const felder = { route: '/api/apps/:appId/pages/:slug', url: '/api/apps/3/pages/kunden' };
    expect(maskLogFields(felder)).toBe(felder);
  });
});

describe('Fehlermeldung aus dem Browser: Route und Text werden vor dem Ablegen maskiert', () => {
  it('eine gemeldete Webhook-Adresse steht maskiert im Puffer, die Seite bleibt lesbar', async () => {
    const nutzer = signToken({
      userId: 2,
      username: 'betrachter',
      displayName: 'Testperson',
      domain: 'beispiel',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });
    const res = await request(app)
      .post('/api/client-errors')
      .set('Authorization', `Bearer ${nutzer}`)
      .send({
        message: `Abruf von https://beispiel.invalid/api/hooks/${TOKEN} fehlgeschlagen`,
        route: `/api/hooks/${TOKEN}`,
      });

    expect(res.status).toBe(200);
    const [zeile] = pufferZeilen();
    expect(JSON.stringify(zeile)).not.toContain(TOKEN);
    expect(zeile?.[4]).toBe('/api/hooks/:token');
    expect(zeile?.[7]).toBe('Abruf von https://beispiel.invalid/api/hooks/:token fehlgeschlagen');

    queryMock.mockClear();
    await request(app)
      .post('/api/client-errors')
      .set('Authorization', `Bearer ${nutzer}`)
      .send({ message: 'Seite kaputt', route: '/apps/3/kunden' });
    expect(pufferZeilen()[0]?.[4]).toBe('/apps/3/kunden');
  });
});
