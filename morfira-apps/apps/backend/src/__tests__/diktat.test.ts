import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * Dictation (ADR 0522): audio from the browser becomes text via the local transcription service.
 *
 * Promised: the audio goes only to the bundle's service (internal fetch, never any other path);
 * a dictation is checked against the quota like every model call and booked in usage — without
 * wording; the gate is that of the writing assistant (`aiAssist`, not just for reading); and without a
 * service there is a clear message instead of an error.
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
const { AppError } = await import('../middleware/error-handler.js');
const { diktatSprache, diktatStatus, diktatText, resetDiktatStatus, tonEndung, DIKTAT_MAX_BYTES } =
  await import('../services/transkription/diktat.js');

const app = createApp();
const token = (isAdmin = false) =>
  signToken({
    userId: 2,
    username: 'anna',
    displayName: 'Anna',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

const editor = (config: Record<string, unknown>, element_type = 'notebook') => ({
  id: 9,
  element_type,
  ref_name: 'notizbuch',
  config,
  data_source: null,
});
function db(elemente: ReturnType<typeof editor>[]) {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
    if (/application_page_element/i.test(sql)) {
      const ids = (params[2] as number[] | undefined) ?? [];
      const rows = elemente.filter((e) => ids.length === 0 || ids.includes(e.id));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}
const antwort = (status: number, body: unknown) => ({
  response: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  url: 'http://transkription:8000/x',
});
const TON = Buffer.from('nicht wirklich Ton, aber Bytes');
const diktiere = (query = 'pageId=2&elementId=9&language=de', mime = 'audio/webm;codecs=opus') =>
  request(app)
    .post(`/api/apps/3/ai/dictation?${query}`)
    .set('Authorization', `Bearer ${token()}`)
    .set('Content-Type', mime)
    .send(TON);

const eigen = config as unknown as { transkriptionUrl?: string; transkriptionModel: string };

beforeEach(() => {
  queryMock.mockReset();
  guardedFetch.mockReset();
  assertWithinAiBudget.mockReset();
  assertWithinAiBudget.mockResolvedValue(undefined);
  assertFeatureEnabled.mockReset();
  assertFeatureEnabled.mockResolvedValue(undefined);
  recordAiUsage.mockReset();
  recordAiUsage.mockResolvedValue(undefined);
  resetDiktatStatus();
  eigen.transkriptionUrl = 'http://transkription:8000';
  eigen.transkriptionModel = 'Systran/faster-whisper-small';
  db([editor({ aiAssist: true })]);
  ruht.mockReset();
  ruht.mockResolvedValue(null);
});

describe('der Weg des Tons', () => {
  it('geht als Datei an den Dienst des Bündels — interner Abruf, Modell und Sprache dabei', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: '  Das Gerüst   steht.\n' }));
    const res = await diktiere();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ text: 'Das Gerüst steht.' });
    const [url, init, ziel] = guardedFetch.mock.calls[0]!;
    expect(url).toBe('http://transkription:8000/v1/audio/transcriptions');
    expect(ziel).toEqual({ kind: 'internal', label: 'transkription' });
    const form = (init as { body: FormData }).body;
    expect(form.get('model')).toBe('Systran/faster-whisper-small');
    expect(form.get('language')).toBe('de');
    const datei = form.get('file') as File;
    expect(datei.name).toBe('diktat.webm');
    expect(Buffer.from(await datei.arrayBuffer()).equals(TON)).toBe(true);
  });

  it('eine Sprache, die kein Kürzel ist, reist nicht mit — an ihre Stelle tritt die der Person', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: 'x' }));
    await diktiere('pageId=2&elementId=9&language=de;rm%20-rf').set('Accept-Language', 'en-GB');
    expect((guardedFetch.mock.calls[0]![1] as { body: FormData }).body.get('language')).toBe('en');
  });

  it('without `language`, the person’s language from Accept-Language, otherwise the instance language', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: 'x' }));
    await diktiere('pageId=2&elementId=9').set('Accept-Language', 'en-US,en;q=0.9');
    expect((guardedFetch.mock.calls[0]![1] as { body: FormData }).body.get('language')).toBe('en');
    await diktiere('pageId=2&elementId=9');
    expect((guardedFetch.mock.calls[1]![1] as { body: FormData }).body.get('language')).toBe(
      config.defaultLocale
    );
    expect(diktatSprache(['en', 'de'], 'de')).toBe('en');
    expect(diktatSprache('english', 'de')).toBe('de');
    expect(diktatSprache(undefined, 'kaputt')).toBeUndefined();
  });

  it('nimmt nur Ton-Formate der Aufnahme an', async () => {
    expect((await diktiere(undefined, 'application/pdf')).status).toBe(400);
    expect(guardedFetch).not.toHaveBeenCalled();
    expect(tonEndung('audio/webm;codecs=opus')).toBe('webm');
    expect(tonEndung('audio/mp4')).toBe('m4a');
    expect(tonEndung('text/plain')).toBeNull();
  });
});

describe('Kontingent, Nachweis, Modul-Schalter', () => {
  it('prüft vor dem Aufruf das Kontingent und bucht danach — ohne Wortlaut', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: 'Vierhundert Ziegel in Anthrazit.' }));
    await diktiere();
    expect(assertFeatureEnabled).toHaveBeenCalledWith('ai');
    expect(assertWithinAiBudget).toHaveBeenCalledWith({ kind: 'write', appId: 3 });
    const eintrag = recordAiUsage.mock.calls[0]![0] as Record<string, unknown>;
    expect(eintrag).toMatchObject({
      bearer: 'anna',
      appId: 3,
      kind: 'write',
      model: 'Systran/faster-whisper-small',
      inputTokens: 0,
      estimated: true,
      ok: true,
      dataLocation: 'local',
      costSource: 'none',
    });
    expect(eintrag['outputTokens']).toBeGreaterThan(0);
    expect(JSON.stringify(eintrag)).not.toContain('Ziegel');
  });

  it('ist das Kontingent erschöpft, geht kein Ton an den Dienst', async () => {
    assertWithinAiBudget.mockRejectedValue(new AppError(429, 'AI_BUDGET_EXHAUSTED', 'voll'));
    const res = await diktiere();
    expect(res.status).toBe(429);
    expect(guardedFetch).not.toHaveBeenCalled();
    expect(recordAiUsage).not.toHaveBeenCalled();
  });

  it('ein gescheiterter Aufruf wird als Fehlschlag gebucht, die Antwort des Dienstes nicht weitergereicht', async () => {
    guardedFetch.mockResolvedValue(antwort(500, 'Traceback mit dem ganzen Text des Diktats'));
    const res = await diktiere();
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain('Traceback');
    expect(recordAiUsage.mock.calls[0]![0]).toMatchObject({
      ok: false,
      errorCode: 'AI_PROVIDER_ERROR',
    });
  });

  it('ein fehlendes Modell ist „nicht eingerichtet“, kein Serverfehler', async () => {
    guardedFetch.mockResolvedValue(antwort(404, { detail: 'not installed' }));
    const res = await diktiere();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AI_NOT_CONFIGURED');
  });
});

describe('die Hürde ist die der Schreibhilfe', () => {
  it('nur mit `aiAssist`, nicht in einem Element nur zum Lesen, nicht ohne Element', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: 'x' }));
    db([editor({})]);
    expect((await diktiere()).status).toBe(403);
    db([editor({ aiAssist: true, readOnly: true })]);
    expect((await diktiere()).status).toBe(403);
    db([]);
    // An element that does not exist on the page is “not found” — as with the writing assistant.
    expect((await diktiere()).status).toBe(404);
    expect(guardedFetch).not.toHaveBeenCalled();
    db([editor({ aiAssist: true }, 'note-editor')]);
    expect((await diktiere()).status).toBe(200);
  });

  it('ohne Seite und Element, ohne Anmeldung oder über der Größengrenze gibt es nichts', async () => {
    expect((await diktiere('language=de')).status).toBe(400);
    const ohne = await request(app)
      .post('/api/apps/3/ai/dictation?pageId=2&elementId=9')
      .set('Content-Type', 'audio/webm')
      .send(TON);
    expect(ohne.status).toBe(401);
    const gross = await request(app)
      .post('/api/apps/3/ai/dictation?pageId=2&elementId=9')
      .set('Authorization', `Bearer ${token()}`)
      .set('Content-Type', 'audio/webm')
      .send(Buffer.alloc(DIKTAT_MAX_BYTES + 128 * 1024));
    expect(gross.status).toBeGreaterThanOrEqual(400);
    expect(guardedFetch).not.toHaveBeenCalled();
  });
});

describe('der Dienst ist optional', () => {
  const status = (admin = false) =>
    request(app)
      .get('/api/apps/3/ai/dictation/status')
      .set('Authorization', `Bearer ${token(admin)}`);

  it('ohne Dienst: nicht verfügbar — und kein Aufruf irgendwohin', async () => {
    delete eigen.transkriptionUrl;
    const res = await status();
    expect(res.body.data).toEqual({ available: false, maxSeconds: 300 });
    expect(guardedFetch).not.toHaveBeenCalled();
    expect((await diktiere()).status).toBe(503);
  });

  it('mit Dienst und geladenem Modell: verfügbar; der Stand wird gemerkt', async () => {
    guardedFetch.mockResolvedValue(
      antwort(200, { data: [{ id: 'Systran/faster-whisper-small' }] })
    );
    expect((await status()).body.data.available).toBe(true);
    await status();
    expect(guardedFetch).toHaveBeenCalledTimes(1);
  });

  it('den Grund sieht nur die Verwaltung', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { data: [] }));
    expect((await status()).body.data).toEqual({ available: false, maxSeconds: 300 });
    resetDiktatStatus();
    guardedFetch.mockResolvedValue(antwort(200, { data: [] }));
    expect((await status(true)).body.data).toMatchObject({
      available: false,
      reason: 'model-missing',
      model: 'Systran/faster-whisper-small',
    });
  });

  it('ein nicht erreichbarer Dienst ist kein Fehler der Seite', async () => {
    guardedFetch.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await diktatStatus()).toMatchObject({ available: false, reason: 'unreachable' });
  });
});

describe('die Bausteine (rein)', () => {
  it('der Text eines Diktats ist ein aufgeräumter Absatz', () => {
    expect(diktatText('  Erstens.\n Zweitens.  ')).toBe('Erstens. Zweitens.');
    expect(diktatText(undefined)).toBe('');
  });
});

describe('Diktat der Leiste „Mein Assistent“ (ADR 0574)', () => {
  const leiste = () =>
    request(app)
      .post('/api/assistent/diktat?language=de')
      .set('Authorization', `Bearer ${token()}`)
      .set('Content-Type', 'audio/webm;codecs=opus')
      .send(TON);

  it('ohne App, gebucht wie das Gespräch — der Text geht zurück, nicht als Frage', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: 'Erinnere mich morgen an Kaiser.' }));
    const res = await leiste();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ text: 'Erinnere mich morgen an Kaiser.' });
    expect(ruht).toHaveBeenCalledWith('anna');
    expect(assertWithinAiBudget).toHaveBeenCalledWith({ kind: 'persoenlich', appId: null });
    expect(recordAiUsage.mock.calls[0]![0]).toMatchObject({
      bearer: 'anna',
      appId: null,
      kind: 'persoenlich',
      dataLocation: 'local',
    });
  });

  it('nur wer einen Assistenten hat, der arbeiten darf — sonst geht kein Ton irgendwohin', async () => {
    ruht.mockResolvedValue('nicht-eingerichtet');
    const res = await leiste();
    expect(res.status).toBe(409);
    expect(guardedFetch).not.toHaveBeenCalled();
    ruht.mockResolvedValue('gesperrt');
    expect((await leiste()).status).toBe(409);
  });

  it('the bar passes the person’s language as well', async () => {
    guardedFetch.mockResolvedValue(antwort(200, { text: 'Remind me tomorrow.' }));
    await request(app)
      .post('/api/assistent/diktat')
      .set('Authorization', `Bearer ${token()}`)
      .set('Accept-Language', 'en')
      .set('Content-Type', 'audio/webm;codecs=opus')
      .send(TON);
    expect((guardedFetch.mock.calls[0]![1] as { body: FormData }).body.get('language')).toBe('en');
  });

  it('ohne Anmeldung nichts; der Stand sagt nur verfügbar oder nicht', async () => {
    expect((await request(app).post('/api/assistent/diktat').send(TON)).status).toBe(401);
    guardedFetch.mockResolvedValue(
      antwort(200, { data: [{ id: 'Systran/faster-whisper-small' }] })
    );
    const s = await request(app)
      .get('/api/assistent/diktat/status')
      .set('Authorization', `Bearer ${token()}`);
    expect(s.status).toBe(200);
    expect(s.body.data).toEqual({ available: true, maxSeconds: expect.any(Number) });
  });
});
