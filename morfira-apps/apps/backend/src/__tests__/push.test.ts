import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createECDH } from 'node:crypto';
import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * Web push, prototype for spike V6 (ADR 0576). The promise: off by default; only endpoints of the
 * known push services; the message leaves the house encrypted, without plain text and with
 * named metadata (log without endpoint); expired subscriptions disappear; each person sees and
 * operates only their own devices; only an admin flips the switch.
 */

process.env['SECRETS_KEY'] = 'a'.repeat(64);

// A small in-memory database for the two tables that the push needs.
const einstellungen = new Map<string, string>();
interface Zeile {
  id: number;
  person: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  geraet: string | null;
  angelegt_am: Date;
  zuletzt_ok_am: Date | null;
  letzter_fehler: string | null;
}
let abos: Zeile[] = [];
let naechsteId = 1;
const queryMock = vi.fn(async (sql: string, p: unknown[] = []) => {
  if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
  if (/FROM app\.instance_setting WHERE key/.test(sql)) {
    const v = einstellungen.get(p[0] as string);
    return { rows: v === undefined ? [] : [{ value: v }], rowCount: v === undefined ? 0 : 1 };
  }
  if (/INSERT INTO app\.instance_setting/.test(sql)) {
    const neu = !einstellungen.has(p[0] as string);
    if (neu || /DO UPDATE/.test(sql)) einstellungen.set(p[0] as string, p[1] as string);
    return { rows: [], rowCount: neu ? 1 : 0 };
  }
  if (/INSERT INTO app\.push_abo/.test(sql)) {
    const [person, endpoint, p256dh, auth, geraet] = p as string[];
    const alt = abos.find((a) => a.endpoint === endpoint);
    if (alt)
      Object.assign(alt, {
        person,
        p256dh,
        auth,
        geraet,
        zuletzt_ok_am: null,
        letzter_fehler: null,
      });
    else
      abos.push({
        id: naechsteId++,
        person: person!,
        endpoint: endpoint!,
        p256dh: p256dh!,
        auth: auth!,
        geraet: geraet ?? null,
        angelegt_am: new Date(),
        zuletzt_ok_am: null,
        letzter_fehler: null,
      });
    return { rows: [], rowCount: 1 };
  }
  if (/^\s*SELECT[\s\S]*FROM app\.push_abo WHERE person = \$1/.test(sql)) {
    const rows = abos.filter((a) => a.person === p[0]).map((a) => ({ ...a, id: String(a.id) }));
    return { rows, rowCount: rows.length };
  }
  if (/DELETE FROM app\.push_abo WHERE id = \$1/.test(sql)) {
    const vor = abos.length;
    abos = abos.filter((a) => String(a.id) !== String(p[0]));
    return { rows: [], rowCount: vor - abos.length };
  }
  if (/DELETE FROM app\.push_abo WHERE person = \$1 AND (endpoint|id) = \$2/.test(sql)) {
    const feld = /AND endpoint/.test(sql) ? 'endpoint' : 'id';
    const vor = abos.length;
    abos = abos.filter((a) => !(a.person === p[0] && String(a[feld]) === String(p[1])));
    return { rows: [], rowCount: vor - abos.length };
  }
  if (/UPDATE app\.push_abo/.test(sql)) {
    const a = abos.find((x) => String(x.id) === String(p[0]));
    if (a) {
      a.letzter_fehler = (p[1] as string | null) ?? null;
      if (p[1] === null) a.zuletzt_ok_am = new Date();
    }
    return { rows: [], rowCount: a ? 1 : 0 };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => queryMock(...(a as [string, unknown[]])), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const guardedFetch = vi.fn();
vi.mock('../services/http-fetch.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  guardedFetch: (...a: unknown[]) => guardedFetch(...a),
}));
vi.mock('../services/audit-service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn().mockResolvedValue(undefined),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { istPushDienst, geraetAus, sendeAn } = await import('../services/push/push.js');

const app = createApp();
const token = (username = 'anna', isAdmin = false) =>
  signToken({
    userId: isAdmin ? 1 : 2,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });
const geraet = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return {
    p256dh: e.getPublicKey().toString('base64url'),
    auth: Buffer.alloc(16, 3).toString('base64url'),
  };
};
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123:xyz';
const APPLE = 'https://web.push.apple.com/QGj2ZzN0Yz';
const melde = (endpoint: string, t = token()) =>
  request(app)
    .post('/api/push/abo')
    .set('Authorization', `Bearer ${t}`)
    .set(
      'User-Agent',
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'
    )
    .send({ endpoint, keys: geraet() });
const erlaube = () => einstellungen.set('push.erlaubt', 'true');

beforeEach(() => {
  einstellungen.clear();
  abos = [];
  naechsteId = 1;
  guardedFetch.mockReset();
  guardedFetch.mockImplementation(async () => ({
    response: new Response('', { status: 201 }),
    url: FCM,
  }));
});

describe('reine Prüfungen', () => {
  it('nur Endpunkte der bekannten Push-Dienste, nur https ohne Port', () => {
    expect(istPushDienst(FCM)).toBe(true);
    expect(istPushDienst(APPLE)).toBe(true);
    expect(istPushDienst('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(istPushDienst('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(istPushDienst('http://fcm.googleapis.com/fcm/send/x')).toBe(false);
    expect(istPushDienst('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(istPushDienst('https://fcm.googleapis.com.boese.example/x')).toBe(false);
    expect(istPushDienst('https://192.168.0.10/api')).toBe(false);
    expect(istPushDienst('kein url')).toBe(false);
  });

  it('das Gerät als Beschriftung, nicht als Fingerabdruck', () => {
    expect(
      geraetAus('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1', 'de')
    ).toBe('Safari auf iOS');
    expect(geraetAus('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36')).toBe(
      'Chrome auf Android'
    );
    expect(geraetAus('Mozilla/5.0 (Linux; Android 14) Chrome/131.0', 'en')).toBe(
      'Chrome on Android'
    );
    expect(geraetAus(undefined)).toBeNull();
  });
});

describe('ab Werk aus', () => {
  it('der Stand nennt keinen Schlüssel und keine Geräte; Anmelden und Testen gehen nicht', async () => {
    const s = await request(app).get('/api/push/stand').set('Authorization', `Bearer ${token()}`);
    expect(s.body.data).toEqual({ erlaubt: false, schluessel: null, geraete: [], protokoll: null });
    expect((await melde(FCM)).status).toBe(409);
    const t = await request(app)
      .post('/api/push/test')
      .set('Authorization', `Bearer ${token()}`)
      .send({ verzoegerung: 0 });
    expect(t.status).toBe(409);
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it('den Schalter legt nur ein Admin um', async () => {
    const nein = await request(app)
      .put('/api/push/einstellungen')
      .set('Authorization', `Bearer ${token()}`)
      .send({ erlaubt: true });
    expect(nein.status).toBe(403);
    const ja = await request(app)
      .put('/api/push/einstellungen')
      .set('Authorization', `Bearer ${token('admin', true)}`)
      .send({ erlaubt: true, kontakt: 'mailto:betrieb@firma.example' });
    expect(ja.status).toBe(200);
    expect(ja.body.data).toEqual({ erlaubt: true, kontakt: 'mailto:betrieb@firma.example' });
    const falsch = await request(app)
      .put('/api/push/einstellungen')
      .set('Authorization', `Bearer ${token('admin', true)}`)
      .send({ kontakt: 'irgendwas' });
    expect(falsch.status).toBe(400);
  });
});

describe('anmelden, senden, abmelden', () => {
  it('ein Gerät anmelden: der Stand zeigt Dienst und Beschriftung, nie den Endpunkt', async () => {
    erlaube();
    const r = await melde(FCM);
    expect(r.status).toBe(201);
    const s = await request(app).get('/api/push/stand').set('Authorization', `Bearer ${token()}`);
    expect(s.body.data.schluessel).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(s.body.data.geraete).toEqual([
      expect.objectContaining({ dienst: 'fcm.googleapis.com', geraet: 'Chrome auf Android' }),
    ]);
    expect(JSON.stringify(s.body)).not.toContain('abc123');
  });

  it('fremde Endpunkte und kaputte Schlüssel werden abgewiesen', async () => {
    erlaube();
    expect((await melde('https://192.168.0.10/boese')).status).toBe(400);
    const kaputt = await request(app)
      .post('/api/push/abo')
      .set('Authorization', `Bearer ${token()}`)
      .send({ endpoint: FCM, keys: { p256dh: 'kurz', auth: 'kurz' } });
    expect(kaputt.status).toBe(400);
    expect(abos).toHaveLength(0);
  });

  it('die Testnachricht geht verschlüsselt an den Dienst — mit benannten Metadaten, ohne Klartext', async () => {
    erlaube();
    await melde(FCM);
    const r = await request(app)
      .post('/api/push/test')
      .set('Authorization', `Bearer ${token()}`)
      .send({ verzoegerung: 0 });
    expect(r.status).toBe(200);
    const [url, init, ziel] = guardedFetch.mock.calls[0]!;
    expect(url).toBe(FCM);
    expect(ziel).toEqual({ kind: 'public', resolveDns: true, noRedirect: true });
    expect(init.headers).toMatchObject({
      TTL: '600',
      Urgency: 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
    });
    expect(init.headers.Authorization).toMatch(
      /^vapid t=[^.]+\.[^.]+\.[^,]+, k=[A-Za-z0-9_-]{87}$/
    );
    const koerper = Buffer.from(init.body as Uint8Array);
    expect(koerper.includes(Buffer.from('Testmeldung'))).toBe(false);
    // The log: what went out, without endpoint and without content.
    const p = r.body.data.geraete[0];
    expect(p).toMatchObject({
      dienst: 'fcm.googleapis.com',
      status: 201,
      fehler: null,
      bytes: koerper.length,
    });
    expect(p.vapid).toMatchObject({
      aud: 'https://fcm.googleapis.com',
      sub: 'mailto:webpush@example.org',
    });
    expect(JSON.stringify(r.body)).not.toContain('abc123');
    expect(JSON.stringify(r.body)).not.toContain('Testmeldung');
  });

  it('ein erloschenes Abo (410) verschwindet', async () => {
    erlaube();
    await melde(FCM);
    guardedFetch.mockResolvedValue({ response: new Response('gone', { status: 410 }), url: FCM });
    const p = await sendeAn('anna', { titel: 'x' });
    expect(p[0]).toMatchObject({ status: 410, fehler: 'erloschen (410)' });
    expect(abos).toHaveLength(0);
  });

  it('ein Fehler des Dienstes bleibt am Gerät stehen, ohne zu werfen', async () => {
    erlaube();
    await melde(APPLE);
    guardedFetch.mockResolvedValue({
      response: new Response('{"reason":"BadJwtToken"}', { status: 403 }),
      url: APPLE,
    });
    const p = await sendeAn('anna', { titel: 'x' });
    expect(p[0]!.fehler).toContain('BadJwtToken');
    expect(abos[0]!.letzter_fehler).toContain('403');
  });

  it('jede Person nur ihre eigenen Geräte — entfernen eines fremden ist 404', async () => {
    erlaube();
    await melde(FCM, token('bernd'));
    const fremd = await request(app)
      .delete(`/api/push/abo/${abos[0]!.id}`)
      .set('Authorization', `Bearer ${token('anna')}`);
    expect(fremd.status).toBe(404);
    expect(abos).toHaveLength(1);
    const eigen = await request(app)
      .delete(`/api/push/abo/${abos[0]!.id}`)
      .set('Authorization', `Bearer ${token('bernd')}`);
    expect(eigen.status).toBe(200);
    expect(abos).toHaveLength(0);
  });

  it('meldet sich dasselbe Gerät mit einem anderen Konto an, gehört es nun diesem', async () => {
    erlaube();
    await melde(FCM, token('bernd'));
    await melde(FCM, token('anna'));
    expect(abos).toHaveLength(1);
    expect(abos[0]!.person).toBe('anna');
  });

  it('Testen ohne angemeldetes Gerät: 409; falsche Verzögerung: 400', async () => {
    erlaube();
    const ohne = await request(app)
      .post('/api/push/test')
      .set('Authorization', `Bearer ${token()}`)
      .send({ verzoegerung: 0 });
    expect(ohne.status).toBe(409);
    await melde(FCM);
    const falsch = await request(app)
      .post('/api/push/test')
      .set('Authorization', `Bearer ${token()}`)
      .send({ verzoegerung: 5 });
    expect(falsch.status).toBe(400);
  });
});
