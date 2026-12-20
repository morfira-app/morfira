import {
  APPS_ALARMARTEN,
  CORE_EREIGNIS_BEHANDLUNG,
  CORE_EREIGNISSE,
  type CoreEreignisBehandlung,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { isEmailConfigured } from '../email.js';
import { getInstanceSetting } from '../instance-settings.js';
import { findCoreConnection } from '../ai/core-status.js';
import { buildProviderConfig, listLlmConnections } from '../ai/llm-connections.js';
import { matchesEventPattern } from '../workflows/event-bus.js';
import {
  ALARM_TEST_SETTING,
  parseAlarmTests,
  type AlarmTest,
} from '../betriebs-check/bewertungen.js';
import { leseAlarmEmpfaenger } from './alarm-empfaenger.js';
import {
  instanzAdminNamen,
  letzterCoreEreignisStand,
  type CoreEreignisStand,
} from './core-ereignisse.js';

/**
 * **“Wer bekommt was?” (Who gets what?)** (ADR 0465): a read-only overview of
 * both worlds — which event reaches which recipient over which path. Before, there were three
 * SMTP configurations, two recipient lists and no place that showed both together.
 *
 * The sources, each complete:
 * - **Operational alarms of the apps** (`APPS_ALARMARTEN`) → mail to the recipient list + `ops:alert`;
 * - **Events of the core** (`CORE_EREIGNIS_BEHANDLUNG`) → alarm, notice to the instance admins or log
 *   only, with the count of the last 30 days; plus events that the core sends and this list
 *   does not know (`ohneZuordnung`);
 * - **Channels and rules in the core** (`GET /v1/morfira/notifications`, without configuration);
 * - **Workflows** that listen to `ops:alert`/`ops:resolved`.
 */

export interface CoreWege {
  kind: 'no-core' | 'unreachable' | 'outdated' | 'ok';
  connection?: string;
  reason?: string;
  events: string[];
  channels: Array<{ name: string; plugin: string; events: string[]; active: boolean }>;
  rules: Array<{ event: string; action: string; active: boolean }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const texte = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** Pure: read the reply of `GET /v1/morfira/notifications` (foreign content is dropped). */
export function parseCoreWege(body: unknown, connection: string): CoreWege {
  if (!isRecord(body)) {
    return {
      kind: 'unreachable',
      connection,
      reason: 'unexpected answer',
      events: [],
      channels: [],
      rules: [],
    };
  }
  return {
    kind: 'ok',
    connection,
    events: texte(body['events']),
    channels: (Array.isArray(body['channels']) ? body['channels'] : [])
      .filter(isRecord)
      .map((c) => ({
        name: typeof c['name'] === 'string' ? c['name'] : '?',
        plugin: typeof c['plugin'] === 'string' ? c['plugin'] : '?',
        events: texte(c['events']),
        active: c['active'] !== false,
      })),
    rules: (Array.isArray(body['rules']) ? body['rules'] : []).filter(isRecord).map((r) => ({
      event: typeof r['event'] === 'string' ? r['event'] : '?',
      action: typeof r['action'] === 'string' ? r['action'] : '?',
      active: r['active'] !== false,
    })),
  };
}

/** Where the core itself reports — with the key of the setup status (`act_as`). Never throws. */
export async function fetchCoreWege(fetchImpl: typeof fetch = fetch): Promise<CoreWege> {
  const leer = { events: [], channels: [], rules: [] };
  const core = findCoreConnection(
    await listLlmConnections(null, { activeOnly: true }).catch(() => [])
  );
  if (!core) return { kind: 'no-core', ...leer };
  const cfg = await buildProviderConfig(core);
  if (!cfg.baseUrl)
    return { kind: 'unreachable', connection: core.name, reason: 'no base URL', ...leer };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, '')}/morfira/notifications`, {
      headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
      signal: controller.signal,
    });
    if (res.status === 404) return { kind: 'outdated', connection: core.name, ...leer };
    if (!res.ok) {
      return { kind: 'unreachable', connection: core.name, reason: `HTTP ${res.status}`, ...leer };
    }
    return parseCoreWege(await res.json(), core.name);
  } catch (err) {
    const reason = controller.signal.aborted
      ? 'timeout'
      : err instanceof Error
        ? err.message
        : 'request failed';
    return { kind: 'unreachable', connection: core.name, reason, ...leer };
  } finally {
    clearTimeout(timer);
  }
}

export interface CoreEreignisZeile {
  event: string;
  /** `null` = the core sends it, Morfira does not assign it. */
  behandlung: CoreEreignisBehandlung | null;
  nurBeiFehler: boolean;
  anzahl30: number;
  zuletzt: string | null;
}

export interface BenachrichtigungsUebersicht {
  empfaenger: { adressen: string[]; tests: AlarmTest[]; smtpConfigured: boolean };
  instanzAdmins: string[];
  appsAlarme: readonly string[];
  coreEreignisse: CoreEreignisZeile[];
  /** Events that the core knows and this version of Morfira does not assign. */
  ohneZuordnung: string[];
  core: CoreWege;
  workflows: Array<{ id: number; name: string; pattern: string; active: boolean }>;
  abholung: CoreEreignisStand | null;
}

/** Workflows that an operational alarm (or its recovery) triggers — `ops:alert`, `ops:*`, `*`. */
async function alarmWorkflows(): Promise<BenachrichtigungsUebersicht['workflows']> {
  const { rows } = await pool.query<{
    id: number;
    name: string;
    event_pattern: string;
    active: boolean;
  }>(
    `SELECT w.id, w.name, s.event_pattern, (s.is_active AND w.is_active) AS active
       FROM app.workflow_subscription s
       JOIN app.workflow w ON w.id = s.workflow_id
      ORDER BY w.name, s.event_pattern`
  );
  return rows
    .filter(
      (r) =>
        matchesEventPattern(r.event_pattern, 'ops:alert') ||
        matchesEventPattern(r.event_pattern, 'ops:resolved')
    )
    .map((r) => ({ id: r.id, name: r.name, pattern: r.event_pattern, active: r.active }));
}

async function ereignisZahlen(): Promise<Map<string, { anzahl: number; zuletzt: string | null }>> {
  const { rows } = await pool.query<{ event: string; anzahl: string; zuletzt: Date | null }>(
    `SELECT event, COUNT(*)::text AS anzahl, MAX(core_at) AS zuletzt
       FROM app.core_ereignis
      WHERE core_at > NOW() - INTERVAL '30 days'
      GROUP BY event`
  );
  return new Map(
    rows.map((r) => [
      r.event,
      { anzahl: Number(r.anzahl), zuletzt: r.zuletzt ? new Date(r.zuletzt).toISOString() : null },
    ])
  );
}

export async function benachrichtigungsUebersicht(
  fetchImpl: typeof fetch = fetch
): Promise<BenachrichtigungsUebersicht> {
  const [adressen, testRoh, admins, zahlen, workflows, core] = await Promise.all([
    leseAlarmEmpfaenger(getInstanceSetting),
    getInstanceSetting(ALARM_TEST_SETTING),
    instanzAdminNamen(),
    ereignisZahlen(),
    alarmWorkflows(),
    fetchCoreWege(fetchImpl),
  ]);
  const bekannt = new Set(CORE_EREIGNISSE);
  const gesehen = [...zahlen.keys()].filter((e) => !bekannt.has(e));
  const ohneZuordnung = [
    ...new Set([...core.events.filter((e) => !bekannt.has(e)), ...gesehen]),
  ].sort();
  const zeile = (event: string): CoreEreignisZeile => {
    const z = CORE_EREIGNIS_BEHANDLUNG[event];
    const n = zahlen.get(event);
    return {
      event,
      behandlung: z?.behandlung ?? null,
      nurBeiFehler: z?.nurBeiFehler === true,
      anzahl30: n?.anzahl ?? 0,
      zuletzt: n?.zuletzt ?? null,
    };
  };
  return {
    empfaenger: { adressen, tests: parseAlarmTests(testRoh), smtpConfigured: isEmailConfigured() },
    instanzAdmins: admins,
    appsAlarme: APPS_ALARMARTEN,
    coreEreignisse: [...CORE_EREIGNISSE, ...ohneZuordnung].map(zeile),
    ohneZuordnung,
    core,
    workflows,
    abholung: letzterCoreEreignisStand(),
  };
}
