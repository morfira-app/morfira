/**
 * **Notifications from one hand** (ADR 0465, Core ADR-073): Morfira delivers, the Core reports to
 * Morfira.
 *
 * Two lists that server and UI must read the same way — the delivery (`core-ereignisse.ts`) and
 * the overview “Wer bekommt was?” (who gets what) must never answer differently.
 */

/**
 * What Morfira does with an event of the Core:
 * - `alarm` — an **operations alarm** like the apps' own (`raiseOpsAlert`): mail to every address of the
 *   recipient list and the `ops:alert` event for alarm workflows; debounced per key.
 * - `meldung` — a **message in the bell** to the instance admins (operator and admin accounts); if
 *   Morfira cannot name anyone, it becomes an alarm so that it is not lost.
 * - `protokoll` — only recorded (visible under “Wer bekommt was?”), nobody is woken.
 */
export type CoreEreignisBehandlung = 'alarm' | 'meldung' | 'protokoll';

export interface CoreEreignisZuordnung {
  behandlung: CoreEreignisBehandlung;
  /**
   * Only if the event reports a failure (`payload.status` is not `executed`) — otherwise
   * `protokoll`. For `approval.executed`: the successful execution is known to the human who approved;
   * the failed one after their approval is not.
   */
  nurBeiFehler?: true;
}

/**
 * **Every event the Core sends and what Morfira does with it** — one list (ADR 0465 § 2). The
 * names are the constants `EVENT_*` in `morfira-core/backend/app/autonomy/events.py`; the guard
 * (`core-ereignisse.test.ts`) reads them there and demands a row for each. An event that
 * Morfira does not know (a newer Core) is recorded and shown under “Wer bekommt was?” as “ohne
 * Zuordnung” (unassigned) — never silently discarded.
 *
 * The budgets: `budget.*` are the **budgets in the Core** (limits that the Core enforces itself, page
 * “Budgets im Core”); the alarm is called `core-budget:…`. Morfira's **AI quota** reports
 * as `ai-budget:<rule>` (ADR 0181). Two limits, two counting points (E1) — not merged, but
 * never named so that they could be confused.
 */
export const CORE_EREIGNIS_BEHANDLUNG: Readonly<Record<string, CoreEreignisZuordnung>> = {
  // The core of the phase: an agent waits for a human — they should learn about it in Morfira.
  'approval.requested': { behandlung: 'meldung' },
  'approval.decided': { behandlung: 'protokoll' },
  'approval.executed': { behandlung: 'meldung', nurBeiFehler: true },
  'run.failed': { behandlung: 'alarm' },
  // Core ADR-117: an agent asks the person responsible for it — like an approval, they should
  // learn about it without having Oversight open.
  'question.asked': { behandlung: 'meldung' },
  'budget.warning': { behandlung: 'alarm' },
  'budget.exhausted': { behandlung: 'alarm' },
  'sync.completed': { behandlung: 'protokoll' },
  'sync.failed': { behandlung: 'alarm' },
  'plugin.load_failed': { behandlung: 'alarm' },
  'migration.failed': { behandlung: 'alarm' },
};

/** The Core's events in display order — the keys of the list. */
export const CORE_EREIGNISSE: readonly string[] = Object.keys(CORE_EREIGNIS_BEHANDLUNG);

/** The handling of an event with its payload — `null` for an unknown event. */
export function coreEreignisBehandlung(
  event: string,
  payload: Record<string, unknown> = {}
): CoreEreignisBehandlung | null {
  const z = Object.prototype.hasOwnProperty.call(CORE_EREIGNIS_BEHANDLUNG, event)
    ? CORE_EREIGNIS_BEHANDLUNG[event]
    : undefined;
  if (!z) return null;
  if (z.nurBeiFehler && payload['status'] === 'executed') return 'protokoll';
  return z.behandlung;
}

/**
 * **The operations alarms of the apps** — per kind the prefix of its key (`OpsAlert.key`), in display
 * order. The alarms from Core events are not here, but in
 * {@link CORE_EREIGNIS_BEHANDLUNG}. Guard: `core-ereignisse.test.ts` (every key that
 * `evaluateOpsAlerts`/`evaluateCoreAlerts` form, and the AI quota, have a kind).
 */
export const APPS_ALARMARTEN = [
  'disk',
  'backup-age',
  'backup-extern',
  'retention',
  'intake',
  'abfrage',
  'core',
  'core-zustand',
  'ai-budget',
] as const;

export type AppsAlarmArt = (typeof APPS_ALARMARTEN)[number];

/** The kind of an alarm key (`disk:backups` → `disk`) — `null` if none fits. */
export function appsAlarmArt(key: string): AppsAlarmArt | null {
  const kopf = key.split(':')[0] ?? '';
  return (APPS_ALARMARTEN as readonly string[]).includes(kopf) ? (kopf as AppsAlarmArt) : null;
}

/** At most this many alarm recipients — a list for an operations team, not a distribution list. */
export const ALARM_EMPFAENGER_MAX = 20;
