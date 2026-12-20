import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createHash } from 'node:crypto';

/**
 * Guard for ADR 0518: interventions in the maintenance window.
 *
 * An action needs token + `wartung:act` + a set-up second factor + an open window with exactly this
 * action + a valid TOTP code that was never used before. Every decision is in the customer's log.
 * The customer sets up the factor and opens/closes the window.
 */


const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const TOKEN = 'mfb_wartungsTokenFuerDenTest0123456789abcdefgh';
const TOTP_GEHEIM = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

let scopes: string[];
let totpEingerichtet: boolean;
let fenster: Record<string, unknown> | null;
let letzterSchritt: number | null;
let protokoll: { handlung: string; ok: boolean; grund: string | null }[];

function zeile() {
  return {
    id: 7,
    name: 'Systemhaus',
    kontakt: null,
    scopes,
    expires_at: null,
    angelegt_von: 'verwalterin',
    created_at: new Date(),
    last_used_at: null,
    abrufe: '0',
    revoked_at: null,
    push_url: null,
    push_privat: false,
    totp_eingerichtet_am: totpEingerichtet ? new Date() : null,
    offenes_fenster: fenster,
  };
}

const queryMock = vi.fn((sql: string, p: unknown[] = []) => {
  const leer = Promise.resolve({ rows: [], rowCount: 0 });
  if (sql.includes('FROM app.betreuer') && sql.includes('token_hash = $1')) {
    const passt = p[0] === sha(TOKEN);
    return Promise.resolve({ rows: passt ? [zeile()] : [], rowCount: passt ? 1 : 0 });
  }
  if (sql.includes('FROM app.betreuer ORDER BY'))
    return Promise.resolve({ rows: [zeile()], rowCount: 1 });
  if (sql.includes('SELECT totp_letzter_schritt')) {
    return Promise.resolve({
      rows: [{ totp_letzter_schritt: letzterSchritt === null ? null : String(letzterSchritt) }],
      rowCount: 1,
    });
  }
  if (sql.includes('SET totp_letzter_schritt = $2')) {
    const neu = p[1] as number;
    if (letzterSchritt === null || letzterSchritt < neu) {
      letzterSchritt = neu;
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    return leer;
  }
  if (sql.includes('INSERT INTO app.betreuer_handlung')) {
    protokoll.push({ handlung: p[2] as string, ok: p[3] as boolean, grund: p[4] as string | null });
    return leer;
  }
  return leer;
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const setSecretMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../services/secrets/service.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/secrets/service.js')>();
  return {
    ...echt,
    setSecret: setSecretMock,
    deleteSecret: vi.fn(),
    resolveSecret: vi.fn((ref: string) =>
      Promise.resolve(ref === 'db:betreuung.totp.7' ? TOTP_GEHEIM : undefined)
    ),
  };
});
const laeuft = { wert: false };
const runBackupMock = vi.fn().mockResolvedValue({ directory: 'x', sizeBytes: 1 });
vi.mock('../services/backup/service.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/backup/service.js')>();
  return { ...echt, isBackupRunning: () => laeuft.wert, runBackup: runBackupMock };
});
vi.mock('../services/betreuung/statusbericht.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/betreuung/statusbericht.js')>();
  return {
    ...echt,
    erzeugeStatusbericht: vi.fn().mockResolvedValue({ format: 'morfiraStatus:1' }),
  };
});

const auftragMock = vi.fn();
vi.mock('../services/betreuung/rueckweg.js', () => ({ legeAuftragAb: auftragMock }));

const { totpCode, base32Lesen, zeitschritt } = await import('../services/betreuung/totp.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const codeJetzt = (versatz = 0) =>
  totpCode(base32Lesen(TOTP_GEHEIM), zeitschritt(Date.now()) + versatz);
const handle = (h: string, code: string) =>
  request(app)
    .post(`/api/betreuung/wartung/${h}`)
    .set('Authorization', `Bearer ${TOKEN}`)
    .set('X-Morfira-Otp', code);
const offen = (handlungen: string[]) => ({
  id: 11,
  zweck: 'Sicherung prüfen',
  handlungen,
  geoeffnet_von: 'verwalterin',
  geoeffnet_am: new Date().toISOString(),
  endet_am: new Date(Date.now() + 3_600_000).toISOString(),
});

beforeEach(() => {
  scopes = ['status:read', 'wartung:act'];
  totpEingerichtet = true;
  fenster = offen(['betriebsCheck', 'sicherung']);
  letzterSchritt = null;
  protokoll = [];
  laeuft.wert = false;
  runBackupMock.mockClear();
  setSecretMock.mockClear();
});

describe('POST /api/betreuung/wartung/:handlung', () => {
  it('runs an allowed action with a valid code and notes it', async () => {
    const r = await handle('betriebsCheck', codeJetzt());
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ format: 'morfiraStatus:1' });
    expect(protokoll).toEqual([{ handlung: 'betriebsCheck', ok: true, grund: null }]);
  });

  it('accepts a code only once', async () => {
    const code = codeJetzt();
    expect((await handle('betriebsCheck', code)).status).toBe(200);
    expect((await handle('betriebsCheck', code)).status).toBe(401);
    expect(protokoll.at(-1)).toEqual({ handlung: 'betriebsCheck', ok: false, grund: 'code' });
  });

  it('refuses a wrong code', async () => {
    const r = await handle('betriebsCheck', '000000' === codeJetzt() ? '111111' : '000000');
    expect(r.status).toBe(401);
    expect(protokoll).toEqual([{ handlung: 'betriebsCheck', ok: false, grund: 'code' }]);
  });

  it('refuses without a window, outside its actions and without a second factor', async () => {
    expect((await handle('bundleProtokolle', codeJetzt())).status).toBe(403);
    expect(protokoll.at(-1)?.grund).toBe('nicht_erlaubt');
    fenster = null;
    expect((await handle('betriebsCheck', codeJetzt())).status).toBe(403);
    expect(protokoll.at(-1)?.grund).toBe('kein_fenster');
    totpEingerichtet = false;
    expect((await handle('betriebsCheck', codeJetzt())).status).toBe(403);
    expect(protokoll.at(-1)?.grund).toBe('kein_faktor');
  });

  it('refuses a caretaker without wartung:act and an unknown action', async () => {
    scopes = ['status:read'];
    expect((await handle('betriebsCheck', codeJetzt())).status).toBe(403);
    scopes = ['status:read', 'wartung:act'];
    expect((await handle('loeschen', codeJetzt())).status).toBe(404);
  });

  it('starts a backup, but not while one runs', async () => {
    expect((await handle('sicherung', codeJetzt())).body.data).toEqual({ gestartet: true });
    expect(runBackupMock).toHaveBeenCalledWith('betreuer:Systemhaus');
    laeuft.wert = true;
    const r = await handle('sicherung', codeJetzt(1));
    expect(r.status).toBe(409);
    expect(protokoll.at(-1)).toEqual({ handlung: 'sicherung', ok: false, grund: 'laeuft_schon' });
  });
});

describe('neustart über den Rückweg (ADR 0519)', () => {
  it('places an order for the host and names the caretaker', async () => {
    fenster = offen(['neustart']);
    auftragMock.mockResolvedValueOnce({ ok: true, kennung: 'k-1' });
    const r = await handle('neustart', codeJetzt());
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ auftrag: 'k-1' });
    expect(auftragMock).toHaveBeenCalledWith('neustart', 'betreuer:Systemhaus');
  });

  it('refuses while the return path is silent and notes why', async () => {
    fenster = offen(['neustart']);
    auftragMock.mockResolvedValueOnce({ ok: false, grund: 'rueckweg_fehlt' });
    const r = await handle('neustart', codeJetzt());
    expect(r.status).toBe(409);
    expect(protokoll.at(-1)).toEqual({ handlung: 'neustart', ok: false, grund: 'rueckweg_fehlt' });
  });
});

describe('admin: factor and window', () => {
  const admin = `Bearer ${signToken({
    userId: 1,
    username: 'verwalterin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: true,
    isSuperAdmin: false,
  })}`;

  it('sets up the second factor and returns secret and otpauth address once', async () => {
    const r = await request(app).post('/api/admin/betreuer/7/totp').set('Authorization', admin);
    expect(r.status).toBe(200);
    expect(r.body.data.geheimnis).toMatch(/^[A-Z2-7]{32}$/);
    expect(r.body.data.otpauth).toContain(`secret=${r.body.data.geheimnis}`);
    expect(setSecretMock).toHaveBeenCalledWith(
      null,
      'betreuung.totp.7',
      r.body.data.geheimnis,
      'verwalterin'
    );
    expect(JSON.stringify(queryMock.mock.calls)).not.toContain(r.body.data.geheimnis);
  });

  it('opens a window only with a second factor and within eight hours', async () => {
    const body = { stunden: 2, zweck: 'Sicherung prüfen', handlungen: ['sicherung'] };
    expect(
      (
        await request(app)
          .post('/api/admin/betreuer/7/fenster')
          .set('Authorization', admin)
          .send(body)
      ).status
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/admin/betreuer/7/fenster')
          .set('Authorization', admin)
          .send({ ...body, stunden: 9 })
      ).status
    ).toBe(400);
    totpEingerichtet = false;
    expect(
      (
        await request(app)
          .post('/api/admin/betreuer/7/fenster')
          .set('Authorization', admin)
          .send(body)
      ).status
    ).toBe(409);
  });

  it('refuses factor and window for a caretaker without wartung:act', async () => {
    scopes = ['status:read'];
    expect(
      (await request(app).post('/api/admin/betreuer/7/totp').set('Authorization', admin)).status
    ).toBe(409);
  });
});
