import {
  bestandteilSeitenAdresse,
  coreEreignisBehandlung,
  type CoreEreignisBehandlung,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { getActiveAuthProviders } from '../auth/registry.js';
import { betreiber } from '../instance-settings.js';
import { sendToUser } from '../sse-manager.js';
import { findCoreConnection } from '../ai/core-status.js';
import { buildProviderConfig, listLlmConnections } from '../ai/llm-connections.js';
import { raiseOpsAlert, type OpsAlert } from './alerts.js';
import { audit } from '../audit-service.js';
import { betriebsSprache, spracheVon, text, zahl } from '../texte/index.js';

/**
 * **Morfira delivers the core's events** (ADR 0465, Core ADR-073). The core writes every core event
 * into its log — even without a channel —, and this fetch retrieves it via
 * `GET {baseUrl}/morfira/events`: the same path and the same key as the costs (ADR 0463) and the
 * setup status (`act_as`). **No new secret, no path from the core to Morfira** (spike V4: pull
 * instead of push).
 *
 * - **Idempotent:** one row per event in `core_ereignis` with the identifier in the core (unique, migration
 *   273); only what was newly **created** in the process is delivered — and only afterwards (row `offen` (open), then
 *   handled). A restart in between picks up the open rows on the next pass.
 * - **The mark is the table:** the highest `core_id`.
 * - **What happens to an event is stated by a list:** `CORE_EREIGNIS_BEHANDLUNG`
 *   (`@morfira/zod-schemas`) — operational alarm, notice in the bell, or log only. The same list
 *   shows the overview “Wer bekommt was?” (Who gets what?).
 * - **Debounced** like the other alarms: under the same key at most one alarm goes out
 *   in 24 hours — remembered in the table, so also across a restart.
 * - **Delivery deadline:** an event that is older than {@link ZUSTELL_FRIST_MS} when fetched (the first
 *   fetch of an instance, a long outage) is recorded but no longer delivered to anyone.
 * - **Nothing happens without a core or with an unreachable core** — the outage is reported by the
 *   operational alarm `core` (ADR 0460).
 */

/** How often the ticker fetches — an approval should reach a human soon. */
export const ABHOL_INTERVALL_MS = 60_000;
/** Older than this when fetched ⇒ recorded, not delivered (see above). */
export const ZUSTELL_FRIST_MS = 24 * 3_600_000;
/** Under the same alarm key at most one alarm in this time (like `REALERT_MS` of the alarms). */
export const ENTPRELL_MS = 24 * 3_600_000;
/** How long Morfira retains the fetched events (the newest row stays as the mark). */
export const AUFBEWAHRUNG_TAGE = 90;
const SEITE = 200;
const SEITEN_JE_DURCHGANG = 10;
const TIMEOUT_MS = 10_000;

/** An event as the core hands it out (`event_log.events_for_morfira`). */
export interface CoreEreignis {
  id: number;
  event: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export type CoreEreignisStand =
  | { kind: 'no-core' }
  | { kind: 'unreachable'; connection: string; reason: string; at: string }
  | { kind: 'outdated'; connection: string; at: string }
  | { kind: 'ok'; connection: string; at: string; imported: number; zugestellt: number };

/** What became of a row — the values of `core_ereignis.zustellung` (migration 273). */
export type CoreZustellung =
  | 'alarm'
  | 'meldung'
  | 'protokoll'
  | 'entprellt'
  | 'verspaetet'
  | 'unbekannt';

let letzterStand: CoreEreignisStand | null = null;

/** The state of the last fetch — `null` as long as none has run since startup. */
export function letzterCoreEreignisStand(): CoreEreignisStand | null {
  return letzterStand;
}

/** For tests only. */
export function resetCoreEreignisStand(): void {
  letzterStand = null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Pure: an event from the reply — `null` if it looks foreign (then it is left out). */
export function parseCoreEreignis(raw: unknown): CoreEreignis | null {
  if (!isRecord(raw)) return null;
  const { id, event, created_at: at } = raw;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof event !== 'string' || !event || typeof at !== 'string') return null;
  if (Number.isNaN(Date.parse(at))) return null;
  return {
    id,
    event: event.slice(0, 100),
    payload: isRecord(raw['payload']) ? raw['payload'] : {},
    created_at: at,
  };
}

/** A payload value as short text — for keys and sentences. */
function kurz(v: unknown, fallback = '?'): string {
  if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 200);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

function prozent(sprache: string, v: unknown): string {
  return typeof v === 'number' && Number.isFinite(v)
    ? `${zahl(sprache, Math.round(v * 100))} %`
    : '?';
}

/** The scope of a core budget as a short phrase: `agent buchhalter`, `instance`. */
function bereich(p: Record<string, unknown>): string {
  return `${kurz(p['scope_type'])}${
    typeof p['scope_ref'] === 'string' && p['scope_ref'] ? ` ${p['scope_ref']}` : ''
  }`;
}

/**
 * **The alarms from core events** — for each event with handling `alarm`, a key and a
 * sentence in `sprache` (the operators' language). The keys begin with `core-`; the core's budgets are called `core-budget:…` and never
 * `ai-budget:…` (that is Morfira's AI quota, ADR 0181). Guard: every event with
 * handling `alarm` has an entry here (`core-ereignisse.test.ts`).
 */
export const CORE_ALARME: Readonly<
  Record<string, (p: Record<string, unknown>, sprache?: string) => OpsAlert>
> = {
  'run.failed': (p, sprache = betriebsSprache()) => ({
    // Per agent: an agent that fails every hour reports once a day — a second one does not
    // wait until tomorrow.
    key: `core-lauf:${kurz(p['agent'])}`,
    message: text(sprache, 'betrieb.coreLaufGescheitert', {
      agent: kurz(p['agent']),
      ausloeser: kurz(p['trigger'], text(sprache, 'betrieb.unbekannterAusloeser')),
      fehler: kurz(p['error'], text(sprache, 'betrieb.ohneMeldung')),
    }),
  }),
  'budget.warning': (p, sprache = betriebsSprache()) => ({
    key: `core-budget:${kurz(p['scope_type'])}:${kurz(p['scope_ref'], '-')}:warnung`,
    message: text(sprache, 'betrieb.coreBudgetWarnung', {
      bereich: bereich(p),
      anteil: prozent(sprache, p['ratio']),
    }),
  }),
  'budget.exhausted': (p, sprache = betriebsSprache()) => ({
    key: `core-budget:${kurz(p['scope_type'])}:${kurz(p['scope_ref'], '-')}:erschoepft`,
    message: text(sprache, 'betrieb.coreBudgetErschoepft', { bereich: bereich(p) }),
  }),
  'sync.failed': (p, sprache = betriebsSprache()) => ({
    key: `core-sync:${kurz(p['source_id'] ?? p['source'])}`,
    message: text(sprache, 'betrieb.coreAbgleich', {
      quelle: kurz(p['source']),
      fehler: kurz(p['error'], text(sprache, 'betrieb.ohneMeldung')),
    }),
  }),
  'plugin.load_failed': (p, sprache = betriebsSprache()) => ({
    key: `core-plugin:${kurz(p['plugin'])}`,
    message: text(sprache, 'betrieb.corePlugin', {
      plugin: kurz(p['plugin']),
      art: kurz(p['type']),
      fehler: kurz(p['error'], text(sprache, 'betrieb.ohneMeldung')),
    }),
  }),
  'migration.failed': (p, sprache = betriebsSprache()) => ({
    key: `core-migration:${kurz(p['collection'] ?? p['migration_id'])}`,
    message: text(sprache, 'betrieb.coreUmzug', {
      collection: kurz(p['collection']),
      fehler: kurz(p['error'], text(sprache, 'betrieb.ohneMeldung')),
    }),
  }),
};

export interface CoreMeldung {
  title: string;
  body: string;
  level: 'info' | 'warning' | 'error';
  url: string | null;
  /** Key under which the notice goes out as an alarm if there is no recipient. */
  ersatzKey: string;
  /**
   * Whom the notice concerns (ADR 0545): the agent's responsible person, as the core names them in the event. They
   * get {@link fuerEmpfaenger} instead of the version for admins — the oversight, not the
   * administration, which they cannot open. Without this, or if Morfira does not know the person, the
   * notice goes to the instance admins as before.
   */
  empfaenger?: string;
  fuerEmpfaenger?: { body: string; url: string };
  /** The same notice in another language — each recipient gets their own (ADR 0592). */
  neu?: (sprache: string) => CoreMeldung;
}

const AUTONOMIE = (): string | null => bestandteilSeitenAdresse('core-verwaltung', 'autonomie');
/** Where a person decides what their agents request (ADR 0424). */
const AUFSICHT = '/aufsicht';

/** The responsible person from the payload — only if the core names one (Core ADR-093). */
function verantwortlich(p: Record<string, unknown>): { empfaenger?: string } {
  const wer = p['responsible'];
  return typeof wer === 'string' && wer.trim() ? { empfaenger: wer.trim().slice(0, 200) } : {};
}

/**
 * **The notices in the bell** — for each event with handling `meldung`. The core of the phase: an agent
 * of the core waits for an approval, and until now no human learned of it if there was no
 * channel. Guard as with {@link CORE_ALARME}. The builder renders in `sprache` and hands out `neu`
 * to render the same notice in another language (each recipient reads their own).
 */
export const CORE_MELDUNGEN: Readonly<
  Record<string, (p: Record<string, unknown>, sprache?: string) => CoreMeldung>
> = {
  'approval.requested': function bauen(p, sprache = betriebsSprache()): CoreMeldung {
    const werte = {
      agent: kurz(p['requester'], text(sprache, 'betrieb.einAgent')),
      aktion: kurz(p['action_type']),
    };
    return {
      title: text(sprache, 'betrieb.genehmigungTitel', { aktion: werte.aktion }),
      body: text(sprache, 'betrieb.genehmigungAdmin', werte),
      level: 'warning',
      url: AUTONOMIE(),
      ersatzKey: `core-genehmigung:${kurz(p['approval_id'])}`,
      ...verantwortlich(p),
      fuerEmpfaenger: { body: text(sprache, 'betrieb.genehmigungPerson', werte), url: AUFSICHT },
      neu: (andere) => bauen(p, andere),
    };
  },
  'question.asked': function bauen(p, sprache = betriebsSprache()): CoreMeldung {
    const werte = {
      agent: kurz(p['agent'], text(sprache, 'betrieb.einAgent')),
      frage: kurz(p['question']),
    };
    return {
      title: text(sprache, 'betrieb.rueckfrageTitel', { agent: werte.agent }),
      body: text(sprache, 'betrieb.rueckfrageAdmin', werte),
      level: 'warning',
      url: AUFSICHT,
      ersatzKey: `core-rueckfrage:${kurz(p['question_id'])}`,
      ...verantwortlich(p),
      fuerEmpfaenger: { body: text(sprache, 'betrieb.rueckfragePerson', werte), url: AUFSICHT },
      neu: (andere) => bauen(p, andere),
    };
  },
  'approval.executed': function bauen(p, sprache = betriebsSprache()): CoreMeldung {
    const werte = { id: kurz(p['approval_id']), status: kurz(p['status']) };
    return {
      title: text(sprache, 'betrieb.ausfuehrungTitel'),
      body: text(sprache, 'betrieb.ausfuehrungAdmin', werte),
      level: 'error',
      url: AUTONOMIE(),
      ersatzKey: `core-genehmigung-ausfuehrung:${kurz(p['approval_id'])}`,
      ...verantwortlich(p),
      fuerEmpfaenger: { body: text(sprache, 'betrieb.ausfuehrungPerson', werte), url: AUFSICHT },
      neu: (andere) => bauen(p, andere),
    };
  },
};

/**
 * The instance admins that Morfira can **name**: the operator (ADR 0420), every non-blocked
 * local account with admin permission and the name `admin` if an active provider lists it without groups as an
 * admin (the dev login, ADR 0163). An admin who is one only via a group from OIDC/LDAP
 * is stored nowhere — the notice reaches them via the operator.
 */
export async function instanzAdminNamen(): Promise<string[]> {
  const [name, konten] = await Promise.all([
    betreiber(),
    pool
      .query<{ login: string }>(
        `SELECT login FROM app.user_account WHERE is_admin AND NOT locked ORDER BY login`
      )
      .then((r) => r.rows.map((row) => row.login))
      .catch(() => [] as string[]),
  ]);
  const devAdmin = getActiveAuthProviders().some(
    ({ provider }) =>
      provider?.currentPrivileges?.({ username: 'admin', groups: [] }).isAdmin === true
  );
  const gesehen = new Set<string>();
  const ergebnis: string[] = [];
  for (const n of [name, ...konten, ...(devAdmin ? ['admin'] : [])]) {
    if (!n || gesehen.has(n.toLowerCase())) continue;
    gesehen.add(n.toLowerCase());
    ergebnis.push(n);
  }
  return ergebnis;
}

/**
 * Does Morfira know this person? A local account that is not blocked, or someone with a role
 * in any app (this is how people from OIDC/LDAP also end up in the database). An agent's responsible person
 * is free text in the core — a typo there must not send an approval into the void.
 */
export async function istBekanntePerson(name: string): Promise<boolean> {
  try {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM app.user_account WHERE login = $1 AND NOT locked
       UNION ALL
       SELECT 1 FROM app.application_user_role WHERE username = $1
       LIMIT 1`,
      [name]
    );
    return (rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * **Who gets a notice from the core** (ADR 0545): the responsible person, if the core names one and
 * Morfira knows them — in their version, with the path into the oversight. Otherwise the instance admins. Until
 * now every approval request went to all admins, even that of a single person's
 * personal agent; the person themselves learned of it only via the oversight counter.
 */
export async function empfaengerDerMeldung(
  m: CoreMeldung,
  deps: {
    bekannt: (name: string) => Promise<boolean>;
    admins: () => Promise<string[]>;
    /** The language of a person — default: their choice, else the instance default. */
    sprache?: (name: string) => Promise<string>;
  } = {
    bekannt: istBekanntePerson,
    admins: instanzAdminNamen,
  }
): Promise<{ namen: string[]; meldung: CoreMeldung }> {
  if (m.empfaenger && (await deps.bekannt(m.empfaenger))) {
    // The person gets their version in their own language.
    const eigene = m.neu ? m.neu(await (deps.sprache ?? spracheVon)(m.empfaenger)) : m;
    return { namen: [m.empfaenger], meldung: { ...eigene, ...(eigene.fuerEmpfaenger ?? {}) } };
  }
  return { namen: await deps.admins(), meldung: m };
}

/**
 * A notice to its recipients ({@link empfaengerDerMeldung}) — in the core administration app (a
 * notice belongs to an app, migration 008; the bell reads by recipient, not by app). Returns the
 * number of recipients; 0 if there are none or the app is missing — then the notice goes out as an alarm.
 */
export async function stelleCoreMeldungZu(roh: CoreMeldung): Promise<number> {
  const app = await pool.query<{ id: number }>(
    `SELECT id FROM app.application WHERE system_key = 'core-verwaltung' AND is_active = true LIMIT 1`
  );
  const appId = app.rows[0]?.id;
  if (appId === undefined) return 0;
  const { namen: empfaenger, meldung: gemeinsam } = await empfaengerDerMeldung(roh);
  for (const wer of empfaenger) {
    // Admins each read the admin version in their own language; a responsible person's version is
    // already in theirs.
    const m =
      gemeinsam === roh && roh.neu && empfaenger.length > 0
        ? roh.neu(await spracheVon(wer))
        : gemeinsam;
    const payload = { quelle: 'core', ...(m.url ? { url: m.url } : {}) };
    const note = await pool.query<{ id: number; created_at: Date }>(
      `INSERT INTO app.application_notification (app_id, recipient, level, title, body, payload)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
      [appId, wer, m.level, m.title, m.body, JSON.stringify(payload)]
    );
    sendToUser(wer, 'notification', {
      id: note.rows[0]!.id,
      appId,
      level: m.level,
      title: m.title,
      body: m.body,
      createdAt: new Date(note.rows[0]!.created_at).toISOString(),
      ...(m.url ? { url: m.url } : {}),
    });
  }
  return empfaenger.length;
}

export interface ZustellDeps {
  raise: (alert: OpsAlert) => void;
  melde: (m: CoreMeldung) => Promise<number>;
  now: () => Date;
  /** Writes the permanent record of a decided approval (ADR 0617); without it nothing is recorded. */
  belege?: (beleg: FreigabeBeleg) => Promise<void>;
}

/**
 * The permanent record of a **decided approval of the Core** (ADR 0617, README limitation “evidence
 * in the Core is time-limited”).
 *
 * The Core deletes decided approvals after `approval_retention_days` (90) and its event log after
 * 30; this table of events goes after 90 days as well. What stays is the audit log of Apps — it is
 * append-only for the runtime role and has no retention from the factory.
 */
export interface FreigabeBeleg {
  /** Identifier of the approval in the Core. */
  id: string;
  /** Who decided, as the Core names them: `admin:<name>`, `regel:<name>`, `system:abbruch:…`. */
  entschiedenVon: string;
  status: string;
  aktion: string | null;
  angefordertVon: string | null;
  entschiedenAm: string | null;
}

const gefuellt = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

/**
 * What an `approval.decided` event says, as a record — or `null` if it carries no decision or the
 * decision was made in Morfira's oversight: that way already writes its own audit entry with the
 * signed-in person (`routes/apps.ts`, object `core_approval`), and one decision should not stand
 * there twice. The Core marks those as `morfira:<name>`.
 */
export function freigabeBeleg(payload: Record<string, unknown>): FreigabeBeleg | null {
  const id = gefuellt(payload['id']);
  const entschiedenVon = gefuellt(payload['decided_by']);
  const status = gefuellt(payload['status']);
  if (!id || !entschiedenVon || !status) return null;
  if (entschiedenVon.startsWith('morfira:')) return null;
  return {
    id,
    entschiedenVon,
    status,
    aktion: gefuellt(payload['action_type']),
    angefordertVon: gefuellt(payload['requester']),
    entschiedenAm: gefuellt(payload['decided_at']),
  };
}

/** `approved` and `rejected` read like the oversight's own entries; everything else keeps its name. */
const BELEG_AKTION: Record<string, string> = { approved: 'approve', rejected: 'reject' };

async function schreibeFreigabeBeleg(b: FreigabeBeleg): Promise<void> {
  await audit({
    username: b.entschiedenVon.slice(0, 200),
    action: (BELEG_AKTION[b.status] ?? b.status).slice(0, 40),
    objectType: 'core_approval',
    objectId: b.id,
    after: {
      status: b.status,
      aktion: b.aktion,
      angefordertVon: b.angefordertVon,
      entschiedenAm: b.entschiedenAm,
      ueber: 'core-ereignis',
    },
  });
}

const STANDARD_DEPS: ZustellDeps = {
  raise: (alert) => raiseOpsAlert(alert),
  melde: stelleCoreMeldungZu,
  now: () => new Date(),
  belege: schreibeFreigabeBeleg,
};

/** An alarm — unless the same key already went out within {@link ENTPRELL_MS}. */
async function alarmieren(
  id: number,
  alert: OpsAlert,
  deps: ZustellDeps
): Promise<{ zustellung: CoreZustellung; alarmKey: string }> {
  const seit = new Date(deps.now().getTime() - ENTPRELL_MS);
  const frueher = await pool.query(
    `SELECT 1 FROM app.core_ereignis
      WHERE alarm_key = $1 AND zustellung = 'alarm' AND empfangen_am > $2 AND id <> $3
      LIMIT 1`,
    [alert.key, seit, id]
  );
  if ((frueher.rowCount ?? 0) > 0) return { zustellung: 'entprellt', alarmKey: alert.key };
  deps.raise(alert);
  return { zustellung: 'alarm', alarmKey: alert.key };
}

/**
 * Pure except for the debounce query: what happens to **one** row. Assignment from
 * `CORE_EREIGNIS_BEHANDLUNG`; without assignment `unbekannt`, beyond the deadline `verspaetet`.
 */
export async function behandle(
  row: { id: number; event: string; payload: Record<string, unknown>; core_at: Date },
  deps: ZustellDeps
): Promise<{ zustellung: CoreZustellung; alarmKey: string | null }> {
  const behandlung: CoreEreignisBehandlung | null = coreEreignisBehandlung(row.event, row.payload);
  if (behandlung === null) return { zustellung: 'unbekannt', alarmKey: null };
  // A decided approval is recorded permanently (ADR 0617) — independent of the delivery deadline
  // below: a decision that arrives late is still a decision someone made.
  if (row.event === 'approval.decided' && deps.belege) {
    const beleg = freigabeBeleg(row.payload);
    if (beleg) await deps.belege(beleg);
  }
  if (behandlung === 'protokoll') return { zustellung: 'protokoll', alarmKey: null };
  if (deps.now().getTime() - row.core_at.getTime() > ZUSTELL_FRIST_MS) {
    return { zustellung: 'verspaetet', alarmKey: null };
  }
  if (behandlung === 'alarm') {
    const bilde = CORE_ALARME[row.event];
    if (!bilde) return { zustellung: 'unbekannt', alarmKey: null };
    return alarmieren(row.id, bilde(row.payload, betriebsSprache()), deps);
  }
  const bilde = CORE_MELDUNGEN[row.event];
  if (!bilde) return { zustellung: 'unbekannt', alarmKey: null };
  const meldung = bilde(row.payload, betriebsSprache());
  if ((await deps.melde(meldung)) > 0) return { zustellung: 'meldung', alarmKey: null };
  // Nobody to name (or the app is missing): the approval should still reach a human.
  return alarmieren(
    row.id,
    { key: meldung.ersatzKey, message: `${meldung.title}. ${meldung.body}` },
    deps
  );
}

/** Create events — each identifier at most once. Returns the number of new ones. */
export async function ereignisseAnlegen(ereignisse: CoreEreignis[]): Promise<number> {
  if (ereignisse.length === 0) return 0;
  const res = await pool.query(
    `INSERT INTO app.core_ereignis (core_id, event, payload, core_at)
     SELECT z.id, z.event, COALESCE(z.payload, '{}'::jsonb), z.created_at
       FROM jsonb_to_recordset($1::jsonb) AS z(id bigint, event text, payload jsonb, created_at timestamptz)
     ON CONFLICT (core_id) DO NOTHING`,
    [JSON.stringify(ereignisse)]
  );
  return res.rowCount ?? 0;
}

/** Handle all open rows, in order of the identifier. Returns the number delivered. */
export async function offeneZustellen(deps: ZustellDeps = STANDARD_DEPS): Promise<number> {
  const { rows } = await pool.query<{
    id: string;
    event: string;
    payload: Record<string, unknown> | null;
    core_at: Date;
  }>(
    `SELECT id, event, payload, core_at FROM app.core_ereignis
      WHERE zustellung = 'offen' ORDER BY core_id LIMIT 500`
  );
  let zugestellt = 0;
  for (const r of rows) {
    const id = Number(r.id);
    let ergebnis: { zustellung: CoreZustellung; alarmKey: string | null };
    try {
      ergebnis = await behandle(
        { id, event: r.event, payload: r.payload ?? {}, core_at: new Date(r.core_at) },
        deps
      );
    } catch (err) {
      // Stays open and comes back on the next pass — but a broken row must not hold up the
      // others.
      logger.warn({ err, event: r.event }, 'core-ereignisse: delivery failed');
      continue;
    }
    await pool.query(`UPDATE app.core_ereignis SET zustellung = $2, alarm_key = $3 WHERE id = $1`, [
      id,
      ergebnis.zustellung,
      ergebnis.alarmKey,
    ]);
    if (ergebnis.zustellung === 'alarm' || ergebnis.zustellung === 'meldung') zugestellt++;
  }
  return zugestellt;
}

async function marke(): Promise<number> {
  const { rows } = await pool.query<{ m: string | null }>(
    `SELECT MAX(core_id)::text AS m FROM app.core_ereignis`
  );
  return rows[0]?.m ? Number(rows[0].m) : 0;
}

/** Old rows go — the newest always stays (it is the mark). */
async function aufraeumen(): Promise<void> {
  await pool.query(
    `DELETE FROM app.core_ereignis
      WHERE empfangen_am < NOW() - make_interval(days => $1)
        AND zustellung <> 'offen'
        AND core_id < (SELECT MAX(core_id) FROM app.core_ereignis)`,
    [AUFBEWAHRUNG_TAGE]
  );
}

/**
 * One pass: fetch pages, create, deliver open rows. **Never throws** — the result is the
 * state that the overview shows.
 */
export async function holeCoreEreignisse(
  fetchImpl: typeof fetch = fetch,
  deps: ZustellDeps = STANDARD_DEPS
): Promise<CoreEreignisStand> {
  const at = new Date().toISOString();
  let stand: CoreEreignisStand;
  try {
    stand = await durchgang(fetchImpl, deps, at);
  } catch (err) {
    logger.warn({ err }, 'core-ereignisse: fetching from the core failed');
    const core = findCoreConnection(
      await listLlmConnections(null, { activeOnly: true }).catch(() => [])
    );
    stand = core
      ? { kind: 'unreachable', connection: core.name, reason: 'internal error', at }
      : { kind: 'no-core' };
  }
  letzterStand = stand;
  return stand;
}

async function durchgang(
  fetchImpl: typeof fetch,
  deps: ZustellDeps,
  at: string
): Promise<CoreEreignisStand> {
  const core = findCoreConnection(await listLlmConnections(null, { activeOnly: true }));
  if (!core) return { kind: 'no-core' };
  const cfg = await buildProviderConfig(core);
  if (!cfg.baseUrl)
    return { kind: 'unreachable', connection: core.name, reason: 'no base URL', at };
  const basis = cfg.baseUrl.replace(/\/$/, '');
  let neu = 0;
  let nach = await marke();
  let fehler: CoreEreignisStand | null = null;
  for (let seite = 0; seite < SEITEN_JE_DURCHGANG; seite++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetchImpl(`${basis}/morfira/events?limit=${SEITE}&after=${nach}`, {
        headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
        signal: controller.signal,
      });
    } catch (err) {
      const reason = controller.signal.aborted
        ? 'timeout'
        : err instanceof Error
          ? err.message
          : 'request failed';
      fehler = { kind: 'unreachable', connection: core.name, reason, at };
      break;
    } finally {
      clearTimeout(timer);
    }
    // A core before ADR-073 does not know the endpoint: no error, just nothing to fetch.
    if (res.status === 404) {
      fehler = { kind: 'outdated', connection: core.name, at };
      break;
    }
    if (!res.ok) {
      fehler = { kind: 'unreachable', connection: core.name, reason: `HTTP ${res.status}`, at };
      break;
    }
    const body = (await res.json()) as unknown;
    if (!isRecord(body) || !Array.isArray(body['events'])) {
      fehler = { kind: 'unreachable', connection: core.name, reason: 'unexpected answer', at };
      break;
    }
    const ereignisse = body['events']
      .map(parseCoreEreignis)
      .filter((e): e is CoreEreignis => e !== null && e.id > nach);
    neu += await ereignisseAnlegen(ereignisse);
    const naechste =
      typeof body['next'] === 'number' && Number.isSafeInteger(body['next']) ? body['next'] : nach;
    if (body['more'] !== true || naechste <= nach) break;
    nach = naechste;
  }
  // Even after an error: what has already been created (or stayed open from an earlier pass)
  // is delivered.
  const zugestellt = await offeneZustellen(deps);
  await aufraeumen().catch((err: unknown) =>
    logger.warn({ err }, 'core-ereignisse: cleanup failed')
  );
  return fehler ?? { kind: 'ok', connection: core.name, at, imported: neu, zugestellt };
}

let ticker: ReturnType<typeof setInterval> | null = null;
let start: ReturnType<typeof setTimeout> | null = null;

/** The ticker in the running server (never in tests): shortly after startup, then every minute. */
export function initCoreEreignisAbholung(): void {
  if (ticker) return;
  const lauf = () =>
    void alsBetrieb('core-ereignisse', () => holeCoreEreignisse()).catch((err: unknown) =>
      logger.warn({ err }, 'core-ereignisse: pass failed')
    );
  start = setTimeout(lauf, 20_000);
  start.unref?.();
  ticker = setInterval(lauf, ABHOL_INTERVALL_MS);
  ticker.unref?.();
}

export function stopCoreEreignisAbholung(): void {
  if (start) clearTimeout(start);
  if (ticker) clearInterval(ticker);
  start = null;
  ticker = null;
}
