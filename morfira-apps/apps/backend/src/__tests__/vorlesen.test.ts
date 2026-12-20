import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * Read aloud (ADR 0575): answers in the bar are turned into sound in the bundle's dictation service.
 *
 * What is promised: the text goes only to the bundle's service (internal call) — **prepared** and
 * as a single part; quota and usage record as with the conversation, without wording; only someone
 * who has an assistant that may work; without a voice there is a clear message.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const guardedFetch = vi.fn();
vi.mock('../services/http-fetch.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  guardedFetch: (...a: unknown[]) => guardedFetch(...a),
}));
vi.mock('../services/actions/url-guard.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertPluginUrl: vi.fn().mockResolvedValue(undefined),
}));
const assertWithinAiBudget = vi.fn();
vi.mock('../services/ai/ai-budget.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertWithinAiBudget: (...a: unknown[]) => assertWithinAiBudget(...a),
}));
const recordAiUsage = vi.fn();
vi.mock('../services/ai/ai-usage.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  recordAiUsage: (...a: unknown[]) => recordAiUsage(...a),
}));
const assertFeatureEnabled = vi.fn();
vi.mock('../services/feature-flags.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertFeatureEnabled: (...a: unknown[]) => assertFeatureEnabled(...a),
}));
const ruht = vi.fn();
vi.mock('../services/assistent-zugang.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assistentRuht: (...a: unknown[]) => ruht(...a),
}));

const { config } = await import('../config.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { resetVorlesenStatus, vorleseSprache, vorlesenStatus, VORLESEN_STIMMEN } =
  await import('../services/transkription/vorlesen.js');
const DE = VORLESEN_STIMMEN.de;
const EN = VORLESEN_STIMMEN.en;

const app = createApp();
const token = () =>
  signToken({
    userId: 2,
    username: 'anna',
    displayName: 'Anna',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  });
const MP3 = Buffer.from('ID3 nicht wirklich mp3');
const ton = () => ({
  response: new Response(new Uint8Array(MP3), {
    status: 200,
    headers: { 'content-type': 'audio/mp3' },
  }),
  url: 'http://transkription:8000/v1/audio/speech',
});
const json = (status: number, body: unknown) => ({
  response: new Response(JSON.stringify(body), { status }),
  url: 'http://transkription:8000/x',
});
const eigen = config as unknown as { transkriptionUrl: string | undefined };
const ANTWORT =
  'Ich habe die Erinnerung für den 03.12.2026 um 09:00 Uhr angelegt. Die Rechnung RE-2026-0099 über 1.250,00 Euro ist offen.';
const lies = (body: unknown, sprache = 'de') =>
  request(app)
    .post('/api/assistent/vorlesen')
    .set('Authorization', `Bearer ${token()}`)
    .set('Accept-Language', sprache)
    .send(body as object)
    .buffer(true)
    .parse((res, cb) => {
      const teile: Buffer[] = [];
      res.on('data', (c: Buffer) => teile.push(c));
      res.on('end', () => cb(null, Buffer.concat(teile)));
    });

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string) =>
    ROLLEN_ABFRAGE.test(sql) ? alsMitglied() : Promise.resolve({ rows: [], rowCount: 0 })
  );
  guardedFetch.mockReset();
  assertWithinAiBudget.mockReset();
  assertWithinAiBudget.mockResolvedValue(undefined);
  assertFeatureEnabled.mockReset();
  assertFeatureEnabled.mockResolvedValue(undefined);
  recordAiUsage.mockReset();
  recordAiUsage.mockResolvedValue(undefined);
  ruht.mockReset();
  ruht.mockResolvedValue(null);
  resetVorlesenStatus();
  eigen.transkriptionUrl = 'http://transkription:8000';
});

describe('der Weg des Texts', () => {
  it('ein aufbereiteter Teil geht an den Dienst des Bündels; zurück kommt MP3 mit der Zahl der Teile', async () => {
    guardedFetch.mockResolvedValue(ton());
    const res = await lies({ text: ANTWORT, teil: 0 });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.headers['x-vorlesen-teile']).toBe('2');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(res.body as Buffer, MP3)).toBe(0);

    const [url, init, ziel] = guardedFetch.mock.calls[0]!;
    expect(url).toBe('http://transkription:8000/v1/audio/speech');
    expect(ziel).toEqual({ kind: 'internal', label: 'transkription' });
    expect(JSON.parse(init.body as string)).toEqual({
      model: DE.modell,
      voice: DE.stimme,
      input: 'Ich habe die Erinnerung für den dritten Dezember 2026 um 9 Uhr angelegt.',
      response_format: 'mp3',
    });
  });

  it('der zweite Teil ist der Rest — aufbereitet vom Server, nicht vom Browser', async () => {
    guardedFetch.mockResolvedValue(ton());
    expect((await lies({ text: ANTWORT, teil: 1 })).status).toBe(200);
    expect(JSON.parse(guardedFetch.mock.calls[0]![1].body as string).input).toBe(
      'Die Rechnung R E 2026 Nummer 99 über 1250 Euro ist offen.'
    );
  });

  it('Kontingent vorher, Verbrauch danach — wie das Gespräch, ohne Wortlaut', async () => {
    guardedFetch.mockResolvedValue(ton());
    await lies({ text: ANTWORT, teil: 0 });
    expect(assertFeatureEnabled).toHaveBeenCalledWith('ai');
    expect(assertWithinAiBudget).toHaveBeenCalledWith({ kind: 'persoenlich', appId: null });
    const gebucht = recordAiUsage.mock.calls[0]![0] as Record<string, unknown>;
    expect(gebucht).toMatchObject({
      bearer: 'anna',
      appId: null,
      kind: 'persoenlich',
      model: DE.modell,
      dataLocation: 'local',
      ok: true,
      estimated: true,
    });
    expect(JSON.stringify(gebucht)).not.toContain('Erinnerung');
  });
});

describe('Grenzen und Auskünfte', () => {
  it('nur wer einen Assistenten hat, der arbeiten darf — sonst geht kein Text irgendwohin', async () => {
    ruht.mockResolvedValue('gesperrt');
    expect((await lies({ text: ANTWORT, teil: 0 })).status).toBe(409);
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it('ohne Anmeldung nichts', async () => {
    const res = await request(app).post('/api/assistent/vorlesen').send({ text: 'x', teil: 0 });
    expect(res.status).toBe(401);
  });

  it('leerer Text, fehlender oder zu großer Teil: 400, ohne Aufruf', async () => {
    expect((await lies({ text: '  ', teil: 0 })).status).toBe(400);
    expect((await lies({ text: ANTWORT })).status).toBe(400);
    expect((await lies({ text: ANTWORT, teil: 5 })).status).toBe(400);
    expect((await lies({ text: 'x'.repeat(12_001), teil: 0 })).status).toBe(400);
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it('ohne Dienst: 503, bevor Text irgendwohin geht', async () => {
    eigen.transkriptionUrl = undefined;
    expect((await lies({ text: ANTWORT, teil: 0 })).status).toBe(503);
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it('Stimme fehlt im Dienst (404): 503 mit klarem Grund, gebucht als Fehler', async () => {
    guardedFetch.mockResolvedValue(json(404, { detail: 'not installed' }));
    const res = await lies({ text: ANTWORT, teil: 0 });
    expect(res.status).toBe(503);
    expect(recordAiUsage.mock.calls[0]![0]).toMatchObject({ ok: false });
  });

  it('der Stand: verfügbar nur, wenn die Stimme im Dienst steht', async () => {
    guardedFetch.mockResolvedValue(json(200, { data: [{ id: 'Systran/faster-whisper-small' }] }));
    expect(await vorlesenStatus()).toEqual({ available: false, reason: 'voice-missing' });
    resetVorlesenStatus();
    guardedFetch.mockResolvedValue(json(200, { data: [{ id: DE.modell }] }));
    const s = await request(app)
      .get('/api/assistent/vorlesen/status')
      .set('Authorization', `Bearer ${token()}`)
      .set('Accept-Language', 'de');
    expect(s.status).toBe(200);
    expect(s.body.data).toEqual({ available: true });
    resetVorlesenStatus();
    eigen.transkriptionUrl = undefined;
    expect(await vorlesenStatus()).toEqual({ available: false, reason: 'not-installed' });
  });
});

describe('the voice follows the person’s language', () => {
  const ENGLISH =
    'I set the reminder for 2026-12-03 at 09:00. Invoice RE-2026-0099 for €1,250.00 is open.';

  it('English interface: English voice, English preparation', async () => {
    guardedFetch.mockImplementation(() => Promise.resolve(ton()));
    expect((await lies({ text: ENGLISH, teil: 0 }, 'en-GB,en;q=0.9')).status).toBe(200);
    expect(JSON.parse(guardedFetch.mock.calls[0]![1].body as string)).toEqual({
      model: EN.modell,
      voice: EN.stimme,
      input: "I set the reminder for December third, 2026 at 9 o'clock.",
      response_format: 'mp3',
    });
    expect((await lies({ text: ENGLISH, teil: 1 }, 'en')).status).toBe(200);
    expect(JSON.parse(guardedFetch.mock.calls[1]![1].body as string).input).toBe(
      'Invoice R E 2026 number 99 for 1250 euros is open.'
    );
    expect(recordAiUsage.mock.calls[0]![0]).toMatchObject({ model: EN.modell });
  });

  it('a language without a voice falls back to the instance language', async () => {
    const eigeneSprache = config as unknown as { defaultLocale: string };
    const vorher = eigeneSprache.defaultLocale;
    try {
      eigeneSprache.defaultLocale = 'en';
      expect(vorleseSprache('fr')).toBe('en');
      expect(vorleseSprache(null)).toBe('en');
      eigeneSprache.defaultLocale = 'de';
      expect(vorleseSprache('fr')).toBe('de');
      expect(vorleseSprache('en-US')).toBe('en');
      eigeneSprache.defaultLocale = 'fr';
      // Neither the person's nor the instance language has a voice: English.
      expect(vorleseSprache('it')).toBe('en');
    } finally {
      eigeneSprache.defaultLocale = vorher;
    }
  });

  it('status per language: with only the German voice installed, English has no speaker', async () => {
    guardedFetch.mockResolvedValue(json(200, { data: [{ id: DE.modell }] }));
    expect(await vorlesenStatus('de')).toEqual({ available: true });
    expect(await vorlesenStatus('en')).toEqual({ available: false, reason: 'voice-missing' });
    // The list of models is asked once and remembered for both languages.
    expect(guardedFetch).toHaveBeenCalledTimes(1);
    resetVorlesenStatus();
    guardedFetch.mockResolvedValue(json(200, { data: [{ id: DE.modell }, { id: EN.modell }] }));
    const s = await request(app)
      .get('/api/assistent/vorlesen/status')
      .set('Authorization', `Bearer ${token()}`)
      .set('Accept-Language', 'en');
    expect(s.body.data).toEqual({ available: true });
  });
});
