import { sendEmail } from '../email.js';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { getInstanceSetting } from '../instance-settings.js';
import { logger } from '../../logger.js';
import { emitWorkflowEvent } from '../workflows/event-bus.js';
import { getOpsStatus, type OpsStatus } from './status.js';
import { ANGELEGT_FRIST_TAGE } from '../workflows/abfrage/kern.js';
import { bewerteHostMeldung } from './host-meldungen.js';
import { fetchCoreSetupStatus, type CoreStatusResult } from '../ai/core-status.js';
// Pure (without registration) — the same weighting as the core items in the operations check (ADR 0464).
import { coreAusfaelle } from '../betriebs-check/core-bewertung.js';
import { leseAlarmEmpfaenger } from './alarm-empfaenger.js';
import { betriebsSprache, text, zahl, datum } from '../texte/index.js';

/** The reason of a host report in the operators' language — the host script's own text stays as sent. */
function hostGrund(
  lage: { grund: string; schluessel?: string; werte?: Record<string, string | number> },
  sprache: string
): string {
  const w = lage.werte ?? {};
  const am = typeof w['am'] === 'string' ? datum(sprache, w['am']) : '';
  switch (lage.schluessel) {
    case 'meldungUnlesbar':
      return text(sprache, 'betrieb.hostMeldungUnlesbar', { fehler: String(w['fehler'] ?? '') });
    case 'meldungGescheitert':
      return text(sprache, 'betrieb.hostMeldungGescheitert', { am });
    case 'meldungZuAlt':
      return text(sprache, 'betrieb.hostMeldungZuAlt', { stunden: Number(w['stunden'] ?? 0), am });
    default:
      return lage.grund;
  }
}

/**
 * Proactive operational alerts (ADR 0047): the operator must not
 * *have to* look at the dashboard — the software speaks up before something breaks. A
 * 15-minute ticker (only from `index.ts`, never `createApp()`/tests) evaluates the operations status and
 * the state of Morfira Core (ADR 0460) and reports conditions over two channels: email to every
 * address on the recipient list (`ops.alertEmails`, ADR 0465; empty = no mail is sent) and the event
 * `ops:alert` on the
 * server event bus (alert workflows, ADR 0019). De-dup: per alert key, it is reported on entry
 * and again after 24 h at the earliest; recovery emits `ops:resolved`. In-memory state
 * is enough (one process per instance, G8) — after a restart, a condition that persists
 * is deliberately reported once more.
 */

export interface OpsAlert {
  /** Stable key for de-dup, e.g. `disk:backups`, `backup-age`, `intake:3`, `retention:5`. */
  key: string;
  message: string;
}

export interface OpsAlertThresholds {
  diskAlertPercent: number;
  backupAlertHours: number;
}

export const DEFAULT_DISK_ALERT_PERCENT = 85;
export const DEFAULT_BACKUP_ALERT_HOURS = 50;
const TICK_MS = 15 * 60_000;
const REALERT_MS = 24 * 3_600_000;

/**
 * Pure evaluation status → alert list (tested); the message texts are operator-facing and come from
 * the text catalog in `sprache` (default: the instance language).
 */
export function evaluateOpsAlerts(
  status: OpsStatus,
  thresholds: OpsAlertThresholds,
  now = new Date(),
  sprache: string = betriebsSprache()
): OpsAlert[] {
  const alerts: OpsAlert[] = [];

  for (const disk of status.disks) {
    if (disk.usedPercent >= thresholds.diskAlertPercent) {
      alerts.push({
        key: `disk:${disk.key}`,
        message: text(sprache, 'betrieb.festplatteVoll', {
          prozent: zahl(sprache, disk.usedPercent),
          pfad: disk.path,
        }),
      });
    }
  }

  if (status.backup.configured) {
    const last = status.backup.lastSuccessAt ? new Date(status.backup.lastSuccessAt) : null;
    const ageHours = last === null ? null : (now.getTime() - last.getTime()) / 3_600_000;
    if (ageHours === null || ageHours > thresholds.backupAlertHours) {
      const age =
        ageHours === null
          ? text(sprache, 'betrieb.backupNieErfolgreich')
          : text(sprache, 'betrieb.backupSeitStunden', {
              stunden: zahl(sprache, Math.round(ageHours)),
            });
      alerts.push({
        key: 'backup-age',
        message: text(sprache, 'betrieb.backupAlter', {
          alter: age,
          fehler: status.backup.lastRun?.error ?? text(sprache, 'betrieb.unbekannt'),
        }),
      });
    }
  }

  // The off-site copy (ADR 0377): only if there was ever a report — an instance without a host job
  // should not be nagged daily; there the operations check says “no copy known”. If there
  // was one, silence is an alarm: that is exactly how the Synology outage went unnoticed for three months.
  const offsite = bewerteHostMeldung(status.offsite, thresholds.backupAlertHours, now);
  if (offsite.lage === 'gestoert') {
    alerts.push({
      key: 'backup-extern',
      message: text(sprache, 'betrieb.backupExtern', { grund: hostGrund(offsite, sprache) }),
    });
  }

  // A deletion policy that fails breaks the duty to delete — and so far showed up only as a line in the
  // container log (ADR 0174). One key per policy, so that recovery takes effect individually.
  for (const failure of status.retention.failing) {
    alerts.push({
      key: `retention:${failure.policyId}`,
      message: text(sprache, 'betrieb.loeschkonzept', {
        policy: failure.policyId,
        ziel: failure.target,
        fehler: failure.error ?? text(sprache, 'betrieb.unbekannt'),
      }),
    });
  }

  for (const channel of status.intake.stalled) {
    alerts.push({
      key: `intake:${channel.id}`,
      message: text(sprache, 'betrieb.dokumenteneingang', {
        name: channel.name,
        app: channel.appId,
        fehler: channel.lastError ?? text(sprache, 'betrieb.keinErfolgreicherAbruf'),
      }),
    });
  }

  // Query trigger (ADR 0445): paused, sign-in rejected or repeatedly failed. Only the
  // kind — the remote end's text belongs in the administration, not in a mail.
  for (const a of status.abfragen?.gestoert ?? []) {
    alerts.push({
      key: `abfrage:${a.workflowId}:${
        a.art === 'lauf_abgebrochen' ? 'lauf' : a.art === 'rueckstau_alt' ? 'rueckstau' : 'abruf'
      }`,
      message:
        a.art === 'lauf_abgebrochen'
          ? text(sprache, 'betrieb.abrufAbgebrochen', {
              name: a.name,
              laeufe: laeufe(sprache, a.fehlerInFolge),
            })
          : a.art === 'rueckstau_alt'
            ? text(sprache, 'betrieb.abrufRueckstau', {
                name: a.name,
                laeufe: laeufe(sprache, a.fehlerInFolge),
                tage: ANGELEGT_FRIST_TAGE,
              })
            : text(sprache, 'betrieb.abrufGestoert', {
                name: a.name,
                art: a.art,
                folge:
                  a.fehlerInFolge > 0
                    ? text(sprache, 'betrieb.abrufFolge', {
                        anzahl: zahl(sprache, a.fehlerInFolge),
                      })
                    : '',
              }),
    });
  }

  return alerts;
}

/**
 * Pure: the alarm for Morfira Core (ADR 0460). Before, the operations check turned `coreBetrieb`
 * red, but no mail went out — the ticker did not know the core. The same source as there
 * (`fetchCoreSetupStatus`):
 *
 * - **no core configured** (`no-core`): no alarm — an instance without a core has nothing to report;
 * - **not reachable** (network, timeout, rejected key, foreign reply): alarm `core`;
 * - **reachable, reports a failure** (a check with severity “must” is at `fail`, ADR 0464 — until then
 *   the overall status `fail`, Core ADR-064): alarm `core-zustand` with these checks. A warning
 *   stays in the operations check — it is not a failure; likewise a failure of a “should” check (a
 *   model in the core without a key, an embedder that does not answer): since the core also reports
 *   its network probes (Core ADR-072), an instance without AI traffic through the core would
 *   otherwise have a permanent alarm. The same weighting as the items in the operations check (`coreAusfaelle`): red there
 *   means alarm here.
 *
 * Two keys, so that a change from “not reachable” to “reports a failure” is reported as a new
 * condition and each recovery triggers `ops:resolved` individually.
 */
export function evaluateCoreAlerts(
  core: CoreStatusResult,
  sprache: string = betriebsSprache()
): OpsAlert[] {
  if (core.kind === 'no-core') return [];
  if (core.kind === 'unreachable') {
    return [
      {
        key: 'core',
        message: text(sprache, 'betrieb.coreUnerreichbar', {
          verbindung: core.connection,
          grund: core.reason,
        }),
      },
    ];
  }
  const ops = core.status.operations;
  if (ops === 'fehlt' || ops === null) return [];
  const ausfaelle = coreAusfaelle(ops);
  if (ausfaelle.length === 0) return [];
  const auffaellig = ausfaelle.map((c) => `${c.name}: ${c.detail}`).join(' · ');
  return [
    {
      key: 'core-zustand',
      message: text(sprache, 'betrieb.coreAusfall', { ausfaelle: auffaellig }),
    },
  ];
}

function laeufe(sprache: string, n: number): string {
  return n === 1
    ? text(sprache, 'betrieb.lauf1')
    : text(sprache, 'betrieb.laeufe', { anzahl: zahl(sprache, n) });
}

export interface OpsAlerterDeps {
  getStatus: () => Promise<OpsStatus>;
  /** State of Morfira Core (ADR 0460) — `fetchCoreSetupStatus`, replaced in tests. */
  getCoreStatus: () => Promise<CoreStatusResult>;
  getSetting: (key: string) => Promise<string | null>;
  send: (to: string, subject: string, body: string) => Promise<void>;
  emit: (event: string, payload: Record<string, unknown>) => void;
}

function parseThreshold(raw: string | null, fallback: number, min: number, max: number): number {
  const parsed = raw === null ? NaN : parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export async function readAlertThresholds(
  getSetting: (key: string) => Promise<string | null> = getInstanceSetting
): Promise<OpsAlertThresholds> {
  const [disk, backup] = await Promise.all([
    getSetting('ops.diskAlertPercent'),
    getSetting('ops.backupAlertHours'),
  ]);
  return {
    diskAlertPercent: parseThreshold(disk, DEFAULT_DISK_ALERT_PERCENT, 50, 99),
    backupAlertHours: parseThreshold(backup, DEFAULT_BACKUP_ALERT_HOURS, 1, 24 * 30),
  };
}

/** One check pass with de-dup state — testable as a factory (injected deps + clock). */
export function createOpsAlerter(deps: OpsAlerterDeps) {
  const active = new Map<string, { lastSentAt: number }>();

  const check = async function check(now = new Date()): Promise<void> {
    const [status, thresholds, empfaenger, core] = await Promise.all([
      deps.getStatus(),
      readAlertThresholds(deps.getSetting),
      leseAlarmEmpfaenger(deps.getSetting),
      // If the state of the core cannot be determined at all (e.g. the connection list), the
      // pass continues for everything else — without a core alarm, with a log entry.
      deps.getCoreStatus().catch((err: unknown): CoreStatusResult => {
        logger.error({ err }, 'ops alert: core status failed');
        return { kind: 'no-core' };
      }),
    ]);
    const sprache = betriebsSprache();
    const alerts = [
      ...evaluateOpsAlerts(status, thresholds, now, sprache),
      ...evaluateCoreAlerts(core, sprache),
    ];
    const currentKeys = new Set(alerts.map((a) => a.key));

    // Report + forget recovered conditions.
    for (const key of [...active.keys()]) {
      if (!currentKeys.has(key)) {
        active.delete(key);
        deps.emit('ops:resolved', { key });
      }
    }

    for (const alert of alerts) {
      const state = active.get(alert.key);
      if (state && now.getTime() - state.lastSentAt < REALERT_MS) continue;
      active.set(alert.key, { lastSentAt: now.getTime() });
      deps.emit('ops:alert', { key: alert.key, message: alert.message });
      await anAlle(deps.send, empfaenger, alert);
    }
  };
  /**
   * Forgets what has already been reported (ADR 0518): the next pass reports every existing alarm
   * again — e.g. after a caretaker has repaired their recipient.
   */
  return Object.assign(check, { vergiss: () => active.clear() });
}

/**
 * One mail **per address** (ADR 0465): a rejected address does not hold up the others, and nobody
 * sees the addresses of the others. Never throws.
 */
async function anAlle(
  send: OpsAlerterDeps['send'],
  empfaenger: readonly string[],
  alert: OpsAlert
): Promise<void> {
  for (const to of empfaenger) {
    try {
      await send(
        to,
        text(betriebsSprache(), 'betrieb.alarmBetreff', { key: alert.key }),
        alert.message
      );
    } catch (err) {
      logger.error({ err }, 'ops alert email failed');
    }
  }
}

/**
 * An alarm from the event itself instead of from the 15-minute ticker — the AI quota (ADR 0181:
 * the warning threshold is crossed on a model call, not on a pass) and the
 * events of the core (ADR 0465). The same channels as the ticker — event `ops:alert`
 * (alarm workflows) and email to every address on the recipient list —, so an operator does not have to know two
 * kinds of alarm. Debouncing is up to the
 * caller (the quota per rule and day in the database, the core events via
 * `core_ereignis.alarm_key` — both also across a restart). Never throws: the email goes out in the background, a model call does not wait for SMTP.
 */
export function raiseOpsAlert(
  alert: OpsAlert,
  deps: Pick<OpsAlerterDeps, 'getSetting' | 'send' | 'emit'> = {
    getSetting: getInstanceSetting,
    send: async (to, subject, body) => {
      await sendEmail({ to, subject, body });
    },
    emit: emitWorkflowEvent,
  }
): void {
  deps.emit('ops:alert', { key: alert.key, message: alert.message });
  void (async () => {
    await anAlle(deps.send, await leseAlarmEmpfaenger(deps.getSetting), alert);
  })().catch((err: unknown) => logger.error({ err }, 'ops alert email failed'));
}

let ticker: ReturnType<typeof setInterval> | null = null;
let laufenderAlerter: ReturnType<typeof createOpsAlerter> | null = null;

/**
 * Resets the debouncing and checks immediately (ADR 0518, action in the maintenance window). `false` if
 * the ticker is not running (tests, `createApp()` without `index.ts`).
 */
export async function setzeAlarmEntprellungZurueck(): Promise<boolean> {
  if (!laufenderAlerter) return false;
  laufenderAlerter.vergiss();
  await alsBetrieb('ops-alerts', laufenderAlerter);
  return true;
}

export function initOpsAlerts(): void {
  if (ticker) return;
  const check = createOpsAlerter({
    getStatus: getOpsStatus,
    getCoreStatus: () => fetchCoreSetupStatus(),
    getSetting: getInstanceSetting,
    send: async (to, subject, body) => {
      await sendEmail({ to, subject, body });
    },
    emit: emitWorkflowEvent,
  });
  laufenderAlerter = check;
  ticker = setInterval(
    () =>
      void alsBetrieb('ops-alerts', check).catch((err) =>
        logger.error({ err }, 'ops alert check failed')
      ),
    TICK_MS
  );
  ticker.unref?.();
}

export function stopOpsAlerts(): void {
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}
