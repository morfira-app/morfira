import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import {
  selectStalledIntakes,
  type OpsStatus,
  type OpsIntakeChannel,
} from '../services/ops/status.js';
import {
  evaluateOpsAlerts,
  evaluateCoreAlerts,
  createOpsAlerter,
  DEFAULT_DISK_ALERT_PERCENT,
  DEFAULT_BACKUP_ALERT_HOURS,
} from '../services/ops/alerts.js';
import type { CoreStatusResult } from '../services/ai/core-status.js';

const NOW = new Date('2026-07-02T12:00:00Z');

function channel(overrides: Partial<OpsIntakeChannel> = {}): OpsIntakeChannel {
  return {
    id: 1,
    appId: 1,
    name: 'Posteingang',
    intakeType: 'imap',
    lastPolledAt: NOW.toISOString(),
    lastError: null,
    ...overrides,
  };
}

function status(overrides: Partial<OpsStatus> = {}): OpsStatus {
  return {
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
    migrations: { appliedCount: 80, latestApplied: '080_ops_panel.sql', pendingCount: 0 },
    runs24h: { actions: { total: 0, errors: 0 }, workflows: { total: 0, errors: 0 } },
    intake: { activeCount: 0, stalled: [] },
    retention: { failing: [] },
    auditWriteFailures: 0,
    nachweisLuecken: 0,
    offsite: { kind: 'fehlt' },
    ...overrides,
  };
}

const thresholds = {
  diskAlertPercent: DEFAULT_DISK_ALERT_PERCENT,
  backupAlertHours: DEFAULT_BACKUP_ALERT_HOURS,
};

describe('selectStalledIntakes (pure)', () => {
  it('flags channels with a poll error, never-polled and stale channels', () => {
    const fresh = channel({ id: 1 });
    const failed = channel({ id: 2, lastError: 'IMAP login failed' });
    const never = channel({ id: 3, lastPolledAt: null });
    const stale = channel({
      id: 4,
      lastPolledAt: new Date(NOW.getTime() - 2 * 3_600_000).toISOString(),
    });
    const stalled = selectStalledIntakes([fresh, failed, never, stale], 60, NOW);
    expect(stalled.map((c) => c.id)).toEqual([2, 3, 4]);
  });
});

describe('evaluateOpsAlerts (pure)', () => {
  it('is quiet on a healthy status', () => {
    expect(evaluateOpsAlerts(status(), thresholds, NOW)).toEqual([]);
  });

  it('alerts on a full disk but not below the threshold', () => {
    const s = status({
      disks: [
        { key: 'backups', path: '/backups', totalBytes: 100, freeBytes: 10, usedPercent: 90 },
        { key: 'resources', path: '/data', totalBytes: 100, freeBytes: 60, usedPercent: 40 },
      ],
    });
    const alerts = evaluateOpsAlerts(s, thresholds, NOW, 'de');
    expect(alerts.map((a) => a.key)).toEqual(['disk:backups']);
    expect(alerts[0]!.message).toContain('Festplatte 90 % voll (/backups)');
    expect(evaluateOpsAlerts(s, thresholds, NOW, 'en')[0]!.message).toContain(
      'Disk 90% full (/backups)'
    );
  });

  it('alerts when the configured backup is too old or never succeeded', () => {
    const old = status({
      backup: {
        configured: true,
        dir: '/backups',
        running: false,
        keep: 14,
        lastSuccessAt: new Date(NOW.getTime() - 72 * 3_600_000).toISOString(),
        lastRun: null,
      },
    });
    expect(evaluateOpsAlerts(old, thresholds, NOW).map((a) => a.key)).toEqual(['backup-age']);

    const never = status({
      backup: {
        configured: true,
        dir: '/backups',
        running: false,
        keep: 14,
        lastSuccessAt: null,
        lastRun: null,
      },
    });
    expect(evaluateOpsAlerts(never, thresholds, NOW).map((a) => a.key)).toEqual(['backup-age']);
  });

  it('stays quiet on unconfigured backup (dev) and fresh backups', () => {
    const fresh = status({
      backup: {
        configured: true,
        dir: '/backups',
        running: false,
        keep: 14,
        lastSuccessAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
        lastRun: null,
      },
    });
    expect(evaluateOpsAlerts(fresh, thresholds, NOW)).toEqual([]);
    expect(evaluateOpsAlerts(status(), thresholds, NOW)).toEqual([]);
  });

  it('alerts per stalled intake channel', () => {
    const s = status({
      intake: {
        activeCount: 2,
        stalled: [channel({ id: 7, lastError: 'DNS failure' })],
      },
    });
    const alerts = evaluateOpsAlerts(s, thresholds, NOW, 'de');
    expect(alerts.map((a) => a.key)).toEqual(['intake:7']);
    expect(alerts[0]!.message).toContain('DNS failure');
    expect(alerts[0]!.message).toContain('Dokumenteneingang');
    expect(evaluateOpsAlerts(s, thresholds, NOW, 'en')[0]!.message).toContain('Document intake');
  });
});

describe('createOpsAlerter (De-Dup + Re-Alert + Erholung)', () => {
  function makeDeps(statuses: OpsStatus[]) {
    let call = 0;
    const send = vi.fn().mockResolvedValue(undefined);
    const emit = vi.fn();
    const deps = {
      getStatus: () => Promise.resolve(statuses[Math.min(call++, statuses.length - 1)]!),
      getCoreStatus: () => Promise.resolve<CoreStatusResult>({ kind: 'no-core' }),
      getSetting: (key: string) =>
        Promise.resolve(key === 'ops.alertEmail' ? 'ops@firma.de' : null),
      send,
      emit,
    };
    return { deps, send, emit };
  }

  const alarming = status({
    disks: [{ key: 'backups', path: '/b', totalBytes: 100, freeBytes: 5, usedPercent: 95 }],
  });

  it('sends once on entry, not again within 24 h, and emits ops:resolved on recovery', async () => {
    const { deps, send, emit } = makeDeps([alarming, alarming, status()]);
    const check = createOpsAlerter(deps);

    await check(NOW);
    expect(send).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      'ops:alert',
      expect.objectContaining({ key: 'disk:backups' })
    );

    await check(new Date(NOW.getTime() + 15 * 60_000)); // 15 min later: no re-alert
    expect(send).toHaveBeenCalledTimes(1);

    await check(new Date(NOW.getTime() + 30 * 60_000)); // erholt
    expect(emit).toHaveBeenCalledWith('ops:resolved', { key: 'disk:backups' });
  });

  it('re-alerts after 24 h of persistent alarm', async () => {
    const { deps, send } = makeDeps([alarming, alarming]);
    const check = createOpsAlerter(deps);
    await check(NOW);
    await check(new Date(NOW.getTime() + 25 * 3_600_000));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('emits events but sends no email without ops.alertEmail', async () => {
    const send = vi.fn();
    const emit = vi.fn();
    const check = createOpsAlerter({
      getStatus: () => Promise.resolve(alarming),
      getCoreStatus: () => Promise.resolve({ kind: 'no-core' }),
      getSetting: () => Promise.resolve(null),
      send,
      emit,
    });
    await check(NOW);
    expect(send).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(
      'ops:alert',
      expect.objectContaining({ key: 'disk:backups' })
    );
  });
});

/**
 * ADR 0460: when the Core fails, only the operations check turned red — no mail went out. Now the
 * ticker reports it like any other alert, but only if a Core is configured at all.
 */
describe('Alarm bei Core-Ausfall', () => {
  const unerreichbar: CoreStatusResult = {
    kind: 'unreachable',
    connection: 'Umgebung (.env)',
    reason: 'fetch failed',
  };
  function coreMit(opsStatus: string, checks: { name: string; status: string; detail: string }[]) {
    return {
      kind: 'ok',
      connection: 'Core',
      status: {
        identity: { subject: null, scopes: [], actAs: true },
        collections: [],
        privacy: null,
        operations: { status: opsStatus, checks },
      },
    } as CoreStatusResult;
  }

  it('bewertet: kein Core → nichts, unerreichbar → Alarm, Ausfall → Alarm, Warnung → nichts', () => {
    expect(evaluateCoreAlerts({ kind: 'no-core' })).toEqual([]);
    const [nichtDa] = evaluateCoreAlerts(unerreichbar, 'de');
    expect(nichtDa?.key).toBe('core');
    expect(nichtDa?.message).toContain('nicht erreichbar');
    expect(nichtDa?.message).toContain('fetch failed');
    expect(evaluateCoreAlerts(unerreichbar, 'en')[0]?.message).toContain('is not reachable');

    const [ausfall] = evaluateCoreAlerts(
      coreMit('fail', [
        { name: 'database', status: 'fail', detail: 'keine Verbindung' },
        { name: 'disk', status: 'ok', detail: '40 %' },
      ]),
      'de'
    );
    expect(ausfall).toMatchObject({ key: 'core-zustand' });
    expect(ausfall?.message).toContain('database: keine Verbindung');
    expect(ausfall?.message).not.toContain('disk');

    expect(evaluateCoreAlerts(coreMit('warn', []))).toEqual([]);
    expect(evaluateCoreAlerts(coreMit('ok', []))).toEqual([]);
  });

  it('alarmiert nur bei Ausfall einer Muss-Prüfung — ein Modell ohne Schlüssel ist kein Alarm (ADR 0464)', () => {
    // Since the Core also reports its network probes (Core ADR-072), the overall status on an instance with an
    // unused Core model without a key is permanently `fail`. That is a finding
    // in the operations check (yellow), not a mail every quarter hour.
    const nurModell = coreMit('fail', [
      { name: 'disk', status: 'ok', detail: '40 %' },
      { name: 'llm', status: 'fail', detail: 'gpt-4o-mini: kein Schlüssel hinterlegt' },
      { name: 'embedder', status: 'fail', detail: 'litellm_embeddings: nicht erreichbar' },
    ]);
    expect(evaluateCoreAlerts(nurModell)).toEqual([]);

    const [platte] = evaluateCoreAlerts(
      coreMit('fail', [
        { name: 'disk', status: 'fail', detail: '2 GB frei (3 %)' },
        { name: 'llm', status: 'fail', detail: 'gpt-4o-mini: kein Schlüssel hinterlegt' },
      ])
    );
    expect(platte?.key).toBe('core-zustand');
    expect(platte?.message).toContain('disk: 2 GB frei');
    expect(platte?.message).not.toContain('gpt-4o-mini');
  });

  function alerter(cores: CoreStatusResult[]) {
    let call = 0;
    const send = vi.fn().mockResolvedValue(undefined);
    const emit = vi.fn();
    const check = createOpsAlerter({
      getStatus: () => Promise.resolve(status()),
      getCoreStatus: () => Promise.resolve(cores[Math.min(call++, cores.length - 1)]!),
      getSetting: (key: string) =>
        Promise.resolve(key === 'ops.alertEmail' ? 'ops@firma.de' : null),
      send,
      emit,
    });
    return { check, send, emit };
  }

  it('meldet den Ausfall einmal, entprellt 24 h und entwarnt bei Erholung', async () => {
    const { check, send, emit } = alerter([unerreichbar, unerreichbar, { kind: 'no-core' }]);
    await check(NOW);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toBe('Morfira Betriebs-Alarm: core');
    expect(emit).toHaveBeenCalledWith('ops:alert', expect.objectContaining({ key: 'core' }));

    await check(new Date(NOW.getTime() + 15 * 60_000));
    expect(send).toHaveBeenCalledTimes(1);

    await check(new Date(NOW.getTime() + 30 * 60_000));
    expect(emit).toHaveBeenCalledWith('ops:resolved', { key: 'core' });
  });

  it('ohne konfigurierten Core kein Alarm', async () => {
    const { check, send, emit } = alerter([{ kind: 'no-core' }]);
    await check(NOW);
    expect(send).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('scheitert schon die Frage nach dem Core, laufen die anderen Alarme weiter', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const check = createOpsAlerter({
      getStatus: () =>
        Promise.resolve(
          status({
            disks: [{ key: 'b', path: '/b', totalBytes: 100, freeBytes: 5, usedPercent: 95 }],
          })
        ),
      getCoreStatus: () => Promise.reject(new Error('db down')),
      getSetting: (key: string) =>
        Promise.resolve(key === 'ops.alertEmail' ? 'ops@firma.de' : null),
      send,
      emit: vi.fn(),
    });
    await check(NOW);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toBe('Morfira Betriebs-Alarm: disk:b');
  });
});
