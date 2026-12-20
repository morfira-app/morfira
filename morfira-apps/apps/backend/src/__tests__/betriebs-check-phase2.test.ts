import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Operations check phase 2 (ADR 0378, Core ADR-064): updates, certificate (Morfira Core since ADR 0464 in
 * `betriebs-check-core.test.ts`). The statements
 * an operator relies on:
 *
 * - “Morfira ist aktuell” (Morfira is up to date) comes from the host's update message — but only if it speaks of the version
 *   that is **running**. A message from before the last upgrade is not used.
 * - Security updates, restart needs and turned-off auto-updates are open items; ordinary
 *   updates are only a hint that does not color the traffic light.
 * - A certificate under a fifth of remaining lifetime counts as “is no longer renewed” — relative to the
 *   lifetime, so that 12-hour and 90-day certificates have the same rule.
 * - What cannot be determined (connection fails, message incomplete, old Core) is
 *   “not checkable”, never “OK”.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const fetchCoreSetupStatus = vi.fn();
vi.mock('../services/ai/core-status.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/core-status.js')>()),
  fetchCoreSetupStatus,
}));

const leseHostMeldung = vi.fn();
vi.mock('../services/ops/host-meldungen.js', async (orig) => ({
  ...(await orig<typeof import('../services/ops/host-meldungen.js')>()),
  leseHostMeldung,
}));

const checkForUpdate = vi.fn();
vi.mock('../services/ops/update-check.js', () => ({ checkForUpdate }));

const leseZertifikat = vi.fn();
vi.mock('../services/ops/zertifikat.js', () => ({ leseZertifikat }));

const {
  bewerteMorfiraStand,
  bewerteSystemUpdates,
  bewerteZertifikat,
  fuehreBetriebsCheckAus,
  listBetriebsChecks,
} = await import('../services/betriebs-check/index.js');
const { config } = await import('../config.js');
const zertifikatEcht = await vi.importActual<typeof import('../services/ops/zertifikat.js')>(
  '../services/ops/zertifikat.js'
);

const pruefung = (key: string) => listBetriebsChecks().find((c) => c.key === key)!;

beforeEach(() => {
  vi.clearAllMocks();
});

const jetzt = new Date('2026-11-02T12:00:00Z');
const frisch = (werte: unknown) => ({
  kind: 'da',
  ok: true,
  at: new Date().toISOString(),
  detail: null,
  werte,
});

// ── Morfira-Stand ─────────────────────────────────────────────────────────────────────────────

describe('bewerteMorfiraStand', () => {
  const stand = (m: Record<string, unknown>) => ({ morfira: m });

  it('calls newer changes open and names date, hash and subjects', () => {
    const befund = bewerteMorfiraStand(
      stand({
        installiert: 'acbda5f6',
        datum: '2026-11-02',
        verfuegbar: 'ffff0000',
        neu: 2,
        betreffe: ['Neu: A', 'Neu: B'],
      }),
      'acbda5f6'
    );
    expect(befund).toMatchObject({ status: 'todo', grund: 'neuer' });
    expect(befund?.detail).toBe('acbda5f6 (2026-11-02) → 2 newer changes: Neu: A · Neu: B');
    expect(befund).toMatchObject({
      detailKey: 'morfiraNeuer',
      detailWerte: { stand: 'acbda5f6 (2026-11-02)', count: 2, betreffe: ': Neu: A · Neu: B' },
    });
  });

  it('is ok without newer changes', () => {
    expect(
      bewerteMorfiraStand(stand({ installiert: 'abc', datum: '2026-11-01', neu: 0 }), 'abc')
    ).toEqual({ status: 'ok', detail: 'abc (2026-11-01)' });
  });

  it('ignores a report about a version that no longer runs (Gegenprobe: nach dem Upgrade)', () => {
    expect(bewerteMorfiraStand(stand({ installiert: 'alt', neu: 3 }), 'neu')).toBeNull();
  });

  it('makes a failed fetch „nicht prüfbar", never ok', () => {
    expect(
      bewerteMorfiraStand(stand({ installiert: 'abc', fehler: 'git fetch scheiterte' }), 'abc')
    ).toMatchObject({ status: 'unbekannt', grund: 'quelleGestoert' });
  });

  it('falls back when the report has no usable Morfira part', () => {
    expect(bewerteMorfiraStand(null, 'abc')).toBeNull();
    expect(bewerteMorfiraStand({ system: {} }, 'abc')).toBeNull();
    expect(bewerteMorfiraStand(stand({ installiert: 'abc', neu: 'viele' }), 'abc')).toBeNull();
  });
});

describe('Prüfung softwareVersion', () => {
  it('prefers the host report over the feed', async () => {
    leseHostMeldung.mockResolvedValue(
      frisch({ morfira: { installiert: config.suiteVersion, datum: '2026-11-02', neu: 1 } })
    );
    const befund = await pruefung('softwareVersion').pruefe();
    expect(befund).toMatchObject({ status: 'todo', grund: 'neuer' });
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it('asks the feed when the report speaks about another version', async () => {
    leseHostMeldung.mockResolvedValue(frisch({ morfira: { installiert: 'vorher', neu: 4 } }));
    checkForUpdate.mockResolvedValue({
      current: 'x',
      feedError: 'Feed answered with HTTP 404',
      feedFehler: { status: 404 },
    });
    // The sentence in the person's language travels as key and values (ADR 0591, AP4c).
    expect(await pruefung('softwareVersion').pruefe()).toMatchObject({
      status: 'unbekannt',
      detailKey: 'feedHttp',
      detailWerte: { version: 'x', status: 404 },
    });
    expect(checkForUpdate).toHaveBeenCalled();
  });

  it('names an unreachable feed with its error text as a value', async () => {
    leseHostMeldung.mockResolvedValue({ kind: 'fehlt' });
    checkForUpdate.mockResolvedValue({
      current: '1.0.0',
      feedError: 'Feed not reachable: fetch failed',
      feedFehler: { meldung: 'fetch failed' },
    });
    expect(await pruefung('softwareVersion').pruefe()).toMatchObject({
      detailKey: 'feedNichtErreichbar',
      detailWerte: { version: '1.0.0', fehler: 'fetch failed' },
    });
  });

  it('asks the feed without a report', async () => {
    leseHostMeldung.mockResolvedValue({ kind: 'fehlt' });
    checkForUpdate.mockResolvedValue({ current: '1.0.0', updateAvailable: false, feedError: null });
    expect((await pruefung('softwareVersion').pruefe()).status).toBe('ok');
  });
});

// ── Betriebssystem ────────────────────────────────────────────────────────────────────────────

describe('bewerteSystemUpdates', () => {
  const sys = (s: Record<string, unknown>) => ({
    system: {
      name: 'Ubuntu 24.04.5 LTS',
      updates: 0,
      sicherheit: 0,
      neustart: false,
      autoupdates: true,
      listenStand: '2026-11-02T07:19:24Z',
      ...s,
    },
    docker: '29.9.2',
  });

  it('is ok when nothing waits', () => {
    expect(bewerteSystemUpdates(sys({}), jetzt)).toEqual({
      status: 'ok',
      detail: 'Ubuntu 24.04.5 LTS · 0 updates, 0 of them security · Docker 29.9.2',
      detailKey: 'systemStand',
      detailWerte: { system: 'Ubuntu 24.04.5 LTS', updates: 0, sicherheit: 0, docker: '29.9.2' },
      werte: { updates: 0, sicherheit: 0, neustart: false, autoupdates: true },
    });
  });

  it('carries the numbers as measured values, never the system name (ADR 0513)', () => {
    const befund = bewerteSystemUpdates(sys({ updates: 3, sicherheit: 1, neustart: true }), jetzt);
    expect(befund.werte).toEqual({ updates: 3, sicherheit: 1, neustart: true, autoupdates: true });
    expect(JSON.stringify(befund.werte)).not.toContain('Ubuntu');
  });

  it('opens a point for security updates, a pending restart and switched-off autoupdates', () => {
    expect(bewerteSystemUpdates(sys({ updates: 3, sicherheit: 1 }), jetzt).grund).toBe(
      'sicherheit'
    );
    expect(bewerteSystemUpdates(sys({ neustart: true }), jetzt).grund).toBe('neustart');
    expect(bewerteSystemUpdates(sys({ autoupdates: false }), jetzt).grund).toBe('autoupdatesAus');
    for (const s of [{ sicherheit: 1 }, { neustart: true }, { autoupdates: false }]) {
      expect(bewerteSystemUpdates(sys(s), jetzt).status).toBe('todo');
    }
  });

  it('only hints at regular updates — they must not colour the traffic light', () => {
    expect(bewerteSystemUpdates(sys({ updates: 11 }), jetzt)).toMatchObject({
      status: 'warn',
      grund: 'updates',
      schwere: 'info',
    });
  });

  it('warns about stale package lists', () => {
    expect(bewerteSystemUpdates(sys({ listenStand: '2026-10-20T07:00:00Z' }), jetzt)).toMatchObject(
      { status: 'warn', grund: 'listenAlt' }
    );
    expect(bewerteSystemUpdates(sys({ listenStand: null }), jetzt).grund).toBe('listenAlt');
  });

  it('is „nicht prüfbar" for an error or an incomplete report, never ok', () => {
    expect(bewerteSystemUpdates({ system: { fehler: 'kein apt' } }, jetzt).status).toBe(
      'unbekannt'
    );
    expect(bewerteSystemUpdates(sys({ updates: 'viele' }), jetzt).status).toBe('unbekannt');
    expect(bewerteSystemUpdates(null, jetzt).status).toBe('unbekannt');
  });
});

describe('Prüfung systemUpdates', () => {
  it('asks for the setup without a report', async () => {
    leseHostMeldung.mockResolvedValue({ kind: 'fehlt' });
    expect(await pruefung('systemUpdates').pruefe()).toEqual({
      status: 'todo',
      grund: 'keineMeldung',
    });
  });

  it('calls a stale report disturbed', async () => {
    leseHostMeldung.mockResolvedValue({
      kind: 'da',
      ok: true,
      at: '2026-10-01T06:30:00Z',
      detail: null,
      werte: null,
    });
    expect(await pruefung('systemUpdates').pruefe()).toMatchObject({
      status: 'todo',
      grund: 'gestoert',
    });
  });

  it('keeps the traffic light green for regular updates alone', async () => {
    leseHostMeldung.mockResolvedValue(
      frisch({
        system: {
          updates: 11,
          sicherheit: 0,
          neustart: false,
          autoupdates: true,
          listenStand: new Date().toISOString(),
        },
      })
    );
    const stand = await fuehreBetriebsCheckAus([pruefung('systemUpdates')]);
    expect(stand.ergebnisse[0]).toMatchObject({ status: 'warn', schwere: 'info' });
    expect(stand.ampel).toBe('gruen');
  });
});

// ── Zertifikat ────────────────────────────────────────────────────────────────────────────────

describe('bewerteZertifikat', () => {
  // Caddys interne CA: 12 Stunden Laufzeit.
  const z = (ab: string, bis: string, vertraut = false) => ({
    gueltigAb: new Date(ab),
    gueltigBis: new Date(bis),
    aussteller: 'Caddy Local Authority - ECC Intermediate',
    vertraut,
  });

  it('is ok with more than a fifth left and says when the CA is internal', () => {
    expect(bewerteZertifikat(z('2026-11-02T07:33Z', '2026-11-02T19:33Z'), jetzt)).toMatchObject({
      status: 'ok',
      grund: 'intern',
    });
    const oeffentlich = bewerteZertifikat(z('2026-10-01T00:00Z', '2026-12-30T00:00Z', true), jetzt);
    expect(oeffentlich.status).toBe('ok');
    expect(oeffentlich.grund).toBeUndefined();
  });

  it('opens a point below a fifth — Caddy renews at a third, so it no longer does', () => {
    // 12 h lifetime, 2 h left (< 2.4 h).
    expect(bewerteZertifikat(z('2026-11-02T02:00Z', '2026-11-02T14:00Z'), jetzt)).toMatchObject({
      status: 'todo',
      grund: 'erneuertNicht',
    });
    // 90 days, 10 days left (< 18).
    expect(bewerteZertifikat(z('2026-08-14T12:00Z', '2026-11-12T12:00Z', true), jetzt).grund).toBe(
      'erneuertNicht'
    );
  });

  it('opens a point for an expired certificate', () => {
    expect(bewerteZertifikat(z('2026-11-01T00:00Z', '2026-11-01T12:00Z'), jetzt)).toMatchObject({
      status: 'todo',
      grund: 'abgelaufen',
    });
  });
});

describe('Prüfung zertifikat', () => {
  it('skips without an https origin — the https check already reports that', async () => {
    const vorher = config.corsOrigin;
    (config as { corsOrigin: string }).corsOrigin = 'http://localhost:8081';
    try {
      expect(await pruefung('zertifikat').pruefe()).toEqual({ status: 'ok', grund: 'keinHttps' });
      expect(leseZertifikat).not.toHaveBeenCalled();
    } finally {
      (config as { corsOrigin: string }).corsOrigin = vorher;
    }
  });

  it('is „nicht prüfbar" when the connection fails (real TLS attempt against a closed port)', async () => {
    // A port where nobody speaks TLS: accept and close immediately.
    const server = createServer((s) => s.destroy());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as { port: number };
    const vorher = config.corsOrigin;
    (config as { corsOrigin: string }).corsOrigin = `https://127.0.0.1:${port}`;
    leseZertifikat.mockImplementation((o: string) => zertifikatEcht.leseZertifikat(o, 1_000));
    try {
      const stand = await fuehreBetriebsCheckAus([pruefung('zertifikat')]);
      expect(stand.ergebnisse[0]!.status).toBe('unbekannt');
    } finally {
      (config as { corsOrigin: string }).corsOrigin = vorher;
      server.close();
    }
  });
});

// ── Morfira Core: one item per check — `betriebs-check-core.test.ts` (ADR 0464) ───────────────

// ── Texte ─────────────────────────────────────────────────────────────────────────────────────

describe('Texte der Gründe', () => {
  const locales = resolve(import.meta.dirname, '..', '..', '..', 'frontend', 'src', 'locales');
  // Every `grund` that a phase 2 check sets — without text the UI showed only the
  // general sentence for the status, and “restart needed” would read like “something is open”.
  const gruende: Record<string, string[]> = {
    softwareVersion: ['neuer', 'quelleGestoert'],
    systemUpdates: [
      'sicherheit',
      'neustart',
      'autoupdatesAus',
      'listenAlt',
      'updates',
      'keineMeldung',
      'gestoert',
    ],
    zertifikat: ['intern', 'keinHttps', 'abgelaufen', 'erneuertNicht'],
    wurzelzertifikat: [
      'keineDatei',
      'passtNicht',
      'gewechselt',
      'abgelaufen',
      'laeuftAb',
      'pruefportFehlt',
    ],
    coreErreichbar: ['keinCore', 'nichtErreichbar', 'zuAlt', 'ohneAuskunft', 'weitere'],
    corePlatte: ['uebersprungen'],
    coreAblage: ['uebersprungen'],
    coreSchleifen: ['uebersprungen'],
    coreMigrationen: ['uebersprungen'],
    coreSchluessel: ['uebersprungen'],
    coreEmbedder: ['uebersprungen', 'ausstehend'],
    coreModelle: ['uebersprungen', 'ausstehend'],
    coreMailVersand: ['uebersprungen'],
    connectorKonten: ['neuVerbinden', 'nichtVerbunden'],
    bestandteile: ['fehler', 'laeuft', 'geheimnisse', 'aus'],
  };

  it('has a text for every reason in every language', () => {
    for (const l of ['de', 'en']) {
      const texte = JSON.parse(readFileSync(join(locales, `${l}.json`), 'utf8')) as {
        betriebsCheck: { check: Record<string, Record<string, string>> };
      };
      for (const [key, liste] of Object.entries(gruende)) {
        for (const g of liste) {
          expect(texte.betriebsCheck.check[key]?.[g], `${l}: ${key}.${g}`).toBeTruthy();
        }
      }
    }
  });
});
