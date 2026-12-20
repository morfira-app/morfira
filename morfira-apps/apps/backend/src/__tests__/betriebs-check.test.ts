import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Operations check (ADR 0376) and host messages/email in the bundle (ADR 0377). The statements an operator
 * without IT knowledge relies on:
 *
 * - A check that throws or hangs is `unbekannt` (unknown) — **never** `ok`. Green means “checked and good”.
 * - Red means: an important (`muss`) item is open; open items come before completed ones.
 * - The dev login is an open must item, even next to own accounts.
 * - The alarm recipient is green only with an address, delivery path and test mail to exactly this address.
 * - The off-site copy: no message ⇒ open, but **no** alarm; failed/too old/unreadable ⇒
 *   alarm `backup-extern` — that is how the Synology outage went unnoticed for three months.
 * - Every registered check has a title and text per status in both languages.
 * - The bundle passes `SMTP_*` through to `apps-backend`.
 */

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const getActiveAuthProviders = vi.fn();
vi.mock('../services/auth/registry.js', () => ({ getActiveAuthProviders }));

const {
  ampelVon,
  betriebsCheckStand,
  fuehreBetriebsCheckAus,
  verwirfBetriebsCheckStand,
  listBetriebsChecks,
  bewerteAlarmEmpfaenger,
  bewerteHttps,
  devLoginAktiv,
  parseAlarmTest,
} = await import('../services/betriebs-check/index.js');
const { parseHostMeldung, bewerteHostMeldung, leseHostMeldung } =
  await import('../services/ops/host-meldungen.js');
const { evaluateOpsAlerts } = await import('../services/ops/alerts.js');
import type { BetriebsCheck, CheckErgebnis } from '../services/betriebs-check/index.js';
import type { OpsStatus } from '../services/ops/status.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const check = (
  key: string,
  pruefe: BetriebsCheck['pruefe'],
  schwere: BetriebsCheck['schwere'] = 'muss'
): BetriebsCheck => ({
  key,
  thema: 'betrieb',
  schwere,
  pruefe,
});

describe('Register: fuehreBetriebsCheckAus', () => {
  it('turns a throwing check into „unbekannt" with the reason — never ok', async () => {
    const stand = await fuehreBetriebsCheckAus([
      check('wirft', () => Promise.reject(new Error('pool closed'))),
    ]);
    expect(stand.ergebnisse[0]).toMatchObject({
      key: 'wirft',
      status: 'unbekannt',
      detail: 'pool closed',
    });
    expect(stand.ampel).not.toBe('gruen');
  });

  it('turns a hanging check into „unbekannt" after the deadline', async () => {
    const stand = await fuehreBetriebsCheckAus(
      [check('haengt', () => new Promise(() => {})), check('gut', async () => ({ status: 'ok' }))],
      20
    );
    expect(stand.ergebnisse.find((e) => e.key === 'haengt')?.status).toBe('unbekannt');
    expect(stand.ergebnisse.find((e) => e.key === 'gut')?.status).toBe('ok');
  });

  it('sorts open items before done ones, important before recommended', async () => {
    const stand = await fuehreBetriebsCheckAus([
      check('fertig', async () => ({ status: 'ok' })),
      check('empfohlen', async () => ({ status: 'todo' }), 'sollte'),
      check('wichtig', async () => ({ status: 'todo' })),
    ]);
    expect(stand.ergebnisse.map((e) => e.key)).toEqual(['wichtig', 'empfohlen', 'fertig']);
    expect(stand.offenMuss).toBe(1);
    expect(stand.offen).toBe(2);
  });
});

describe('Befund mit eigener Schwere', () => {
  it('overrides the registered severity — a failing off-site copy is important', async () => {
    const stand = await fuehreBetriebsCheckAus([
      check('extern', async () => ({ status: 'todo', schwere: 'muss' }), 'sollte'),
    ]);
    expect(stand.ergebnisse[0]?.schwere).toBe('muss');
    expect(stand.offenMuss).toBe(1);
  });
});

describe('Zwischenstand für das Menü', () => {
  it('reuses the last result within the window, recomputes with 0 and after discarding', async () => {
    let laeufe = 0;
    const checks = [check('zaehler', async () => ({ status: 'ok', detail: String(++laeufe) }))];
    const stand = (alter: number, t: number) => betriebsCheckStand(alter, t, checks);
    verwirfBetriebsCheckStand();
    const t0 = Date.now();
    await stand(60_000, t0);
    await stand(60_000, t0 + 1_000);
    expect(laeufe).toBe(1);
    await stand(0, t0 + 2_000);
    expect(laeufe).toBe(2);
    await stand(60_000, t0 + 3_000);
    expect(laeufe).toBe(2);
    verwirfBetriebsCheckStand();
    await stand(60_000, t0 + 4_000);
    expect(laeufe).toBe(3);
    await stand(60_000, t0 + 70_000);
    expect(laeufe).toBe(4);
    verwirfBetriebsCheckStand();
  });
});

describe('Prüfung devLogin', () => {
  const devLogin = () => listBetriebsChecks().find((c) => c.key === 'devLogin')!;

  it('is an open important item next to personal accounts and names them (Gegenprobe zu „nur local")', async () => {
    getActiveAuthProviders.mockReturnValue([{ type: 'local' }, { type: 'konten' }]);
    poolQuery.mockResolvedValue({ rows: [{ admins: '2' }] });
    expect(await devLogin().pruefe()).toMatchObject({
      status: 'todo',
      grund: 'kontenDa',
      href: '/admin-global/settings',
      tab: 'konten',
    });
    expect(devLogin().schwere).toBe('muss');
  });

  it('asks for accounts first when there are none', async () => {
    getActiveAuthProviders.mockReturnValue([{ type: 'local' }]);
    poolQuery.mockResolvedValue({ rows: [{ admins: '0' }] });
    expect((await devLogin().pruefe()).grund).toBe('keineKonten');
  });

  it('is ok without the dev login', async () => {
    getActiveAuthProviders.mockReturnValue([{ type: 'konten' }]);
    expect((await devLogin().pruefe()).status).toBe('ok');
    expect(poolQuery).not.toHaveBeenCalled();
  });
});

describe('ampelVon', () => {
  const e = (
    schwere: CheckErgebnis['schwere'],
    status: CheckErgebnis['status']
  ): CheckErgebnis => ({
    key: `${schwere}-${status}`,
    thema: 'betrieb',
    schwere,
    status,
  });

  it('is red only for an open important item', () => {
    expect(ampelVon([e('muss', 'todo'), e('sollte', 'ok')])).toBe('rot');
    expect(ampelVon([e('muss', 'warn')])).toBe('gelb');
    expect(ampelVon([e('sollte', 'todo')])).toBe('gelb');
  });

  it('is yellow for „unbekannt" — not knowing is not green', () => {
    expect(ampelVon([e('muss', 'unbekannt'), e('sollte', 'ok')])).toBe('gelb');
  });

  it('is green when everything that counts is ok', () => {
    expect(ampelVon([e('muss', 'ok'), e('info', 'todo')])).toBe('gruen');
  });
});

describe('geteilte Bewertungen', () => {
  it('sees the dev login next to personal accounts', () => {
    expect(devLoginAktiv(['local', 'konten'])).toBe(true);
    expect(devLoginAktiv(['konten', 'oidc'])).toBe(false);
  });

  it('only calls alerts ok with address, delivery and a test mail to exactly that address', () => {
    const test = { email: 'Betrieb@Example.org', at: '2026-11-02T08:00:00Z' };
    expect(bewerteAlarmEmpfaenger({ email: null, smtp: true, test })).toEqual({
      status: 'todo',
      grund: 'keineAdresse',
    });
    expect(bewerteAlarmEmpfaenger({ email: 'betrieb@example.org', smtp: false, test })).toEqual({
      status: 'todo',
      grund: 'keinVersand',
    });
    expect(bewerteAlarmEmpfaenger({ email: 'neu@example.org', smtp: true, test })).toMatchObject({
      status: 'warn',
      grund: 'ungetestet',
    });
    expect(
      bewerteAlarmEmpfaenger({ email: 'betrieb@example.org', smtp: true, test: null }).status
    ).toBe('warn');
    expect(bewerteAlarmEmpfaenger({ email: 'betrieb@example.org', smtp: true, test }).status).toBe(
      'ok'
    );
  });

  it('reads a stored test mail tolerantly', () => {
    expect(parseAlarmTest(null)).toBeNull();
    expect(parseAlarmTest('kaputt')).toBeNull();
    expect(parseAlarmTest('{"email":"a@b.de"}')).toBeNull();
    expect(parseAlarmTest('{"email":"a@b.de","at":"2026-11-02T08:00:00Z"}')).toEqual({
      email: 'a@b.de',
      at: '2026-11-02T08:00:00Z',
    });
  });

  it('judges the public origin: https, local http, open http', () => {
    expect(bewerteHttps('https://192.0.2.10')).toBe('https');
    expect(bewerteHttps('http://localhost:8081')).toBe('lokal');
    expect(bewerteHttps('http://127.0.0.1:8081, https://morfira.example.com')).toBe('lokal');
    expect(bewerteHttps('http://192.0.2.10:8081')).toBe('offen');
    expect(bewerteHttps('https://a.example.com,http://b.example.com')).toBe('offen');
    expect(bewerteHttps('')).toBe('unbekannt');
    expect(bewerteHttps('kein-url')).toBe('unbekannt');
  });
});

describe('Host-Meldungen', () => {
  const now = new Date('2026-11-02T12:00:00Z');

  it('parses a report and rejects anything that is not one', () => {
    expect(
      parseHostMeldung('{"job":"x","ok":true,"at":"2026-11-02T02:00:00Z","detail":"d"}')
    ).toEqual({
      kind: 'da',
      ok: true,
      at: '2026-11-02T02:00:00Z',
      detail: 'd',
      werte: null,
    });
    expect(parseHostMeldung('nicht json').kind).toBe('kaputt');
    expect(parseHostMeldung('{"ok":"ja","at":"2026-11-02T02:00:00Z"}').kind).toBe('kaputt');
    expect(parseHostMeldung('{"ok":true,"at":"gestern"}').kind).toBe('kaputt');
  });

  it('calls a stale success report disturbed — a job that stopped does not report its death', () => {
    const alt = {
      kind: 'da',
      ok: true,
      at: '2026-10-30T02:00:00Z',
      detail: null,
      werte: null,
    } as const;
    expect(bewerteHostMeldung(alt, 50, now).lage).toBe('gestoert');
    const frisch = { ...alt, at: '2026-11-02T02:00:00Z' };
    expect(bewerteHostMeldung(frisch, 50, now)).toEqual({ lage: 'ok', at: frisch.at });
  });

  it('carries the failure reason of a failed run', () => {
    const fehl = {
      kind: 'da',
      ok: false,
      at: '2026-11-02T02:00:00Z',
      detail: 'Synology nicht gemountet',
      werte: null,
    } as const;
    expect(bewerteHostMeldung(fehl, 50, now)).toEqual({
      lage: 'gestoert',
      grund: 'Synology nicht gemountet',
    });
  });

  it('reads the file from <BACKUP_DIR>/meldungen and treats a missing one as „fehlt"', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'meldungen-'));
    expect(await leseHostMeldung('sicherung-extern', dir)).toEqual({ kind: 'fehlt' });
    expect(await leseHostMeldung('sicherung-extern', undefined)).toEqual({ kind: 'fehlt' });
    await mkdir(join(dir, 'meldungen'));
    await writeFile(
      join(dir, 'meldungen', 'sicherung-extern.json'),
      '{"job":"sicherung-extern","ok":true,"at":"2026-11-02T02:00:00Z","detail":"ok"}'
    );
    expect((await leseHostMeldung('sicherung-extern', dir)).kind).toBe('da');
    await expect(leseHostMeldung('../etc/passwd', dir)).rejects.toThrow(/invalid job name/);
  });
});

describe('Alarm backup-extern', () => {
  const thresholds = { diskAlertPercent: 85, backupAlertHours: 50 };
  const base = {
    disks: [],
    dbSizeBytes: 1,
    backup: {
      configured: false,
      dir: null,
      running: false,
      keep: 14,
      lastSuccessAt: null,
      lastRun: null,
    },
    migrations: { appliedCount: 1, latestApplied: null, pendingCount: 0 },
    runs24h: { actions: { total: 0, errors: 0 }, workflows: { total: 0, errors: 0 } },
    intake: { activeCount: 0, stalled: [] },
    retention: { failing: [] },
    auditWriteFailures: 0,
    nachweisLuecken: 0,
  } satisfies Omit<OpsStatus, 'offsite'>;
  const now = new Date('2026-11-02T12:00:00Z');
  const keys = (offsite: OpsStatus['offsite']) =>
    evaluateOpsAlerts({ ...base, offsite }, thresholds, now).map((a) => a.key);

  it('stays quiet without any report — an instance without off-site copy is not nagged daily', () => {
    expect(keys({ kind: 'fehlt' })).toEqual([]);
  });

  it('alerts on a failed, stale or unreadable report', () => {
    const da = { kind: 'da', werte: null } as const;
    expect(keys({ ...da, ok: false, at: '2026-11-02T02:00:00Z', detail: 'x' })).toEqual([
      'backup-extern',
    ]);
    expect(keys({ ...da, ok: true, at: '2026-10-20T02:00:00Z', detail: null })).toEqual([
      'backup-extern',
    ]);
    expect(keys({ kind: 'kaputt', reason: 'not valid JSON' })).toEqual(['backup-extern']);
  });

  it('is quiet on a fresh success', () => {
    expect(
      keys({ kind: 'da', ok: true, at: '2026-11-02T02:00:00Z', detail: null, werte: null })
    ).toEqual([]);
  });

  it('words the reason in the operators’ language — the host script’s own text stays (ADR 0592)', () => {
    const alt = {
      kind: 'da',
      werte: null,
      ok: true,
      at: '2026-10-20T02:00:00Z',
      detail: null,
    } as const;
    const meldung = (offsite: OpsStatus['offsite'], sprache: string) =>
      evaluateOpsAlerts({ ...base, offsite }, thresholds, now, sprache)[0]?.message ?? '';
    expect(meldung(alt, 'de')).toContain('letzte Erfolgsmeldung vor');
    expect(meldung(alt, 'en')).toContain('last success report');
    expect(meldung(alt, 'en')).not.toContain('Erfolgsmeldung');
    const eigen = {
      kind: 'da',
      werte: null,
      ok: false,
      at: '2026-11-02T02:00:00Z',
      detail: 'rsync: 23',
    } as const;
    expect(meldung(eigen, 'en')).toContain('rsync: 23');
  });
});

describe('Texte je Prüfung', () => {
  const locales = resolve(import.meta.dirname, '..', '..', '..', 'frontend', 'src', 'locales');
  const sprachen = ['de', 'en'].map((l) => ({
    l,
    texte: JSON.parse(readFileSync(join(locales, `${l}.json`), 'utf8')) as {
      betriebsCheck: { check: Record<string, Record<string, string>> };
    },
  }));

  it('registers the checks of phases 1 and 2', () => {
    expect(listBetriebsChecks().map((c) => c.key)).toEqual([
      'devLogin',
      'konfiguration',
      'https',
      'zertifikat',
      'wurzelzertifikat',
      'sicherungLokal',
      'sicherungExtern',
      'alarmEmpfaenger',
      'betriebsAlarme',
      'auditLuecken',
      'nachweisLuecken',
      'rueckweg',
      'softwareVersion',
      'systemUpdates',
      'coreErreichbar',
      'corePlatte',
      'coreAblage',
      'coreSchleifen',
      'coreMigrationen',
      'coreSchluessel',
      'coreEmbedder',
      'coreModelle',
      'coreMailVersand',
      'connectorKonten',
      'connectorGueltig',
      'bestandteile',
      'inbetriebnahme',
    ]);
  });

  it('connectorGueltig: nennt jede REST-API, die die aktuellen Regeln nicht besteht (Schlussrunde R4)', async () => {
    const check = listBetriebsChecks().find((c) => c.key === 'connectorGueltig')!;
    poolQuery.mockResolvedValueOnce({
      rows: [
        { name: 'gut', config: { baseUrl: 'https://x.example.org' }, app_slug: 'a', app_name: 'A' },
        {
          name: 'boese',
          config: {
            baseUrl: 'https://x.example.org',
            defaultHeaders: { 'X-HTTP-Method-Override': 'DELETE' },
          },
          app_slug: 'a',
          app_name: 'A',
        },
      ],
    });
    const b = await check.pruefe();
    expect(b).toMatchObject({ status: 'todo', href: '/a/admin/integrations', tab: 'data-sources' });
    expect(b.detail).toBe('boese (A): defaultHeaders.X-HTTP-Method-Override');
    poolQuery.mockResolvedValueOnce({
      rows: [
        { name: 'gut', config: { baseUrl: 'https://x.example.org' }, app_slug: 'a', app_name: 'A' },
      ],
    });
    expect((await check.pruefe()).status).toBe('ok');
  });

  it('has a title and a text for every status in every language', () => {
    for (const { l, texte } of sprachen) {
      for (const c of listBetriebsChecks()) {
        const t = texte.betriebsCheck.check[c.key];
        for (const feld of ['title', 'ok', 'warn', 'todo', 'unbekannt']) {
          expect(t?.[feld], `${l}: betriebsCheck.check.${c.key}.${feld}`).toBeTruthy();
        }
      }
    }
  });
});

describe('E-Mail im Bündel', () => {
  it('passes SMTP_* to apps-backend — without it no alert can ever leave the house', () => {
    const compose = readFileSync(
      resolve(import.meta.dirname, '..', '..', '..', '..', '..', 'docker-compose.morfira.yml'),
      'utf8'
    );
    for (const key of ['HOST', 'PORT', 'SECURE', 'USER', 'PASS', 'FROM']) {
      expect(compose).toContain(`SMTP_${key}: \${APPS_SMTP_${key}`);
    }
  });

  it('passes the OAuth2 sign-in (ADR 0438) — without a default, like the rest', () => {
    const compose = readFileSync(
      resolve(import.meta.dirname, '..', '..', '..', '..', '..', 'docker-compose.morfira.yml'),
      'utf8'
    );
    for (const key of ['TOKEN_URL', 'CLIENT_ID', 'CLIENT_SECRET', 'SCOPE', 'CLIENT_AUTH']) {
      expect(compose).toContain(`SMTP_OAUTH2_${key}: \${APPS_SMTP_OAUTH2_${key}:-}`);
    }
  });
});
