import {
  BESTANDTEIL_SCHLUESSEL,
  bestandteilSeitenAdresse,
  type BestandteilSchluessel,
} from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { config } from '../config.js';
import { getActiveAuthProviders } from './auth/registry.js';
import { getBackupStatus } from './backup/service.js';
import { listLlmConnections } from './ai/llm-connections.js';
import { fetchCoreSetupStatus, type CoreStatusResult } from './ai/core-status.js';
// Directly from the files, not via `betriebs-check/index.js`: the `inbetriebnahme` check reads
// this service, and the index loads it — going through the index would create a cycle.
import { alarmEmpfaengerBefund } from './betriebs-check/pruefungen.js';
import { devLoginAktiv } from './betriebs-check/bewertungen.js';

/**
 * Setup status — "what is still missing for this instance to be fit for production".
 *
 * Until 2026-08-11 `scripts/install.sh` ended with a list of **terminal instructions**
 * ("seed the Administration app", "register the local model", "admin token needed"). Whoever opened
 * the product afterwards saw none of it: no list, no traffic light, no hint that anything is still
 * open at all. For the target segment (mid-sized businesses without IT) an instruction that has
 * only scrolled through a terminal once is not an instruction.
 *
 * This service answers the same questions from the running system. Deliberately separate from
 * `getOpsStatus()` (`services/ops/status.ts`): that is the **continuous monitoring** of a running
 * instance (disk, backup age, error rates). This is about **setup** — questions that are
 * answered exactly once and should never draw attention again afterwards.
 *
 * Each step reports `ok` (done), `todo` (open) or `warn` (works, but is not what you want in
 * production) — plus the place where you resolve it.
 */

export type SetupStepStatus = 'ok' | 'warn' | 'todo';

export interface SetupStep {
  /** Stable key — the frontend uses it to translate title and explanation. */
  key: 'llm' | 'identity' | 'embedder' | 'auth' | 'backup' | 'alerts' | 'firstApp' | 'wissen';
  status: SetupStepStatus;
  /** Short, untranslated factual detail (name of the connection, provider list …). */
  detail?: string;
  /**
   * Finer cause within the status (translatable key) — the same as in the operations check
   * (`alerts`: `tokenGescheitert`, `anmeldungAbgelehnt` …, ADR 0438), so that both say the same thing.
   */
  grund?: string;
  /** Target in the product where the step is completed (relative path). */
  href?: string;
}

export interface SetupStatus {
  steps: SetupStep[];
  /** Open steps (`todo`) — drives the hint on the start screen. */
  openCount: number;
  /** Everything done or deliberately deviated from ⇒ the assistant steps into the background. */
  complete: boolean;
}

/**
 * Where the cross-cutting AI connections are maintained: "KI & Wissen › KI-Modelle" (AI and
 * Knowledge › AI models), first tab "Verbindungen" (connections) (ADR 0462) — without a tab in the address, setup navigates with `to`.
 * Until ADR 0462 "Verbindungen" belonged to the instance, and its first tab was the data sources.
 */
export const KI_VERBINDUNGEN_HREF = '/admin-global/ai-models';

/** A language model must be configured and reachable, otherwise every AI function is dead. */
async function llmStep(): Promise<SetupStep> {
  const connections = await listLlmConnections(null, { activeOnly: true });
  if (connections.length === 0) {
    return { key: 'llm', status: 'todo', href: KI_VERBINDUNGEN_HREF };
  }
  return {
    key: 'llm',
    status: 'ok',
    detail: connections.map((c) => c.name).join(', '),
    href: KI_VERBINDUNGEN_HREF,
  };
}

/**
 * Where the embedder of a knowledge base is switched: the "Collections" tab of the knowledge base in
 * the Administration (ADR 0452) — from the one outline, not as a fixed address.
 */
const CORE_COLLECTIONS_HREF =
  bestandteilSeitenAdresse('core-verwaltung', 'collections') ?? '/admin-global/overview';

/**
 * Does Morfira Core see who is asking? Only with `act_as` on the key does Core take over the identity
 * that Apps sends along (ADR-018) — without it every Apps user is anonymous, and no place reported
 * that (spike Second Brain, V1). If the AI does not run through Morfira Core, the question does not
 * arise: the step is then dropped instead of shining with an answer that means nothing.
 */
export function identityStep(core: CoreStatusResult): SetupStep | null {
  if (core.kind === 'no-core') return null;
  if (core.kind === 'unreachable') {
    return { key: 'identity', status: 'warn', detail: `${core.connection}: ${core.reason}` };
  }
  const { identity } = core.status;
  if (identity.actAs) {
    return {
      key: 'identity',
      status: 'ok',
      ...(identity.subject ? { detail: identity.subject } : {}),
    };
  }
  // Open, not just a warning: private notes and documents with access restrictions simply do not
  // work without `act_as`. The remedy is a key — stored on the connection.
  return {
    key: 'identity',
    status: 'todo',
    detail: identity.subject ?? core.connection,
    href: KI_VERBINDUNGEN_HREF,
  };
}

/**
 * Does the knowledge base search by meaning? The test embedder counts letters — its hits look like
 * search results and even make note search worse (spike V2). A plugin that is not loaded does not
 * search at all. Both are a warning, not an open item: an instance without a knowledge base can be
 * productive, and an evaluation with the test embedder is a deliberate choice.
 */
export function embedderStep(core: CoreStatusResult): SetupStep | null {
  if (core.kind === 'no-core') return null;
  if (core.kind === 'unreachable') {
    return { key: 'embedder', status: 'warn', detail: `${core.connection}: ${core.reason}` };
  }
  const { collections } = core.status;
  const weak = collections.filter((c) => c.semantic !== true);
  if (collections.length === 0 || weak.length > 0) {
    return {
      key: 'embedder',
      status: 'warn',
      ...(weak.length > 0
        ? { detail: weak.map((c) => `${c.name} (${c.embedderPlugin})`).join(', ') }
        : {}),
      href: CORE_COLLECTIONS_HREF,
    };
  }
  const plugins = [...new Set(collections.map((c) => c.embedderPlugin))].join(', ');
  // Does it also answer? Core checks that itself, in the background and cached (Core ADR-072);
  // setup only reads the result along — without a probe of its own (ADR 0464).
  const ops = core.status.operations;
  const probe =
    ops && ops !== 'fehlt' ? (ops.checks.find((c) => c.name === 'embedder') ?? null) : null;
  if (probe?.status === 'fail') {
    return {
      key: 'embedder',
      status: 'warn',
      grund: 'antwortetNicht',
      detail: `${plugins}: ${probe.detail}`,
      href: CORE_COLLECTIONS_HREF,
    };
  }
  return {
    key: 'embedder',
    status: 'ok',
    ...(probe?.status === 'ok' ? { grund: 'antwortet' } : {}),
    detail: plugins,
  };
}

/** The status question to Core must not drag down the whole setup status. */
async function coreStatus(): Promise<CoreStatusResult> {
  try {
    return await fetchCoreSetupStatus();
  } catch (err) {
    return {
      kind: 'unreachable',
      connection: 'Morfira Core',
      reason: err instanceof Error ? err.message : 'status query failed',
    };
  }
}

/**
 * The dev login (`local`) is hard-limited to non-production — if it is running, the instance
 * is not a production one. That is not an error, but it must be visible. Until ADR 0376 this meant "only
 * `local`": next to local accounts (`local,konten`) the step reported `ok`, although every name with
 * the shared password still got in. It now shares the question with the operations check.
 */
export function authStep(
  types: readonly string[] = getActiveAuthProviders().map((p) => p.type)
): SetupStep {
  if (types.length === 0) return { key: 'auth', status: 'todo' };
  return {
    key: 'auth',
    status: devLoginAktiv(types) ? 'warn' : 'ok',
    detail: types.join(', '),
  };
}

/** Without `BACKUP_DIR` the scheduler does not run — the instance then does not back itself up. */
async function backupStep(): Promise<SetupStep> {
  const status = await getBackupStatus();
  if (!status.configured)
    return { key: 'backup', status: 'todo', href: '/admin-global/operations' };
  if (!status.lastSuccessAt) {
    // Configured, but never run successfully: the first run is pending or failed.
    return { key: 'backup', status: 'warn', href: '/admin-global/operations' };
  }
  return {
    key: 'backup',
    status: 'ok',
    detail: status.lastSuccessAt,
    href: '/admin-global/operations',
  };
}

/**
 * Without an alert address the instance never reports on its own — the whole point of the
 * operations ticker (ADR 0047) hangs on this field. Since ADR 0377 what counts is no longer "entered"
 * but "arrives": address, delivery route and a successful test mail — the same assessment as in the
 * operations check.
 */
async function alertsStep(): Promise<SetupStep> {
  const befund = await alarmEmpfaengerBefund();
  return {
    key: 'alerts',
    status: befund.status,
    ...(befund.grund ? { grund: befund.grund } : {}),
    ...(befund.detail ? { detail: befund.detail } : {}),
    // The recipient list has been under "Benachrichtigungen" (notifications) since ADR 0465.
    href: befund.href ?? '/admin-global/notifications',
  };
}

/**
 * An instance without an app is set up, but unused. No built-in part of Morfira counts — neither
 * the Core administration (ADR 0452) nor Knowledge (ADR 0453): both come with the software, otherwise the
 * step would be done from the first start.
 */
async function firstAppStep(): Promise<SetupStep> {
  const res = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM app.application
      WHERE system_key IS NULL OR system_key <> ALL($1::text[])`,
    [BESTANDTEIL_SCHLUESSEL]
  );
  const count = Number(res.rows[0]?.count ?? 0);
  return count > 0
    ? { key: 'firstApp', status: 'ok', detail: String(count) }
    : { key: 'firstApp', status: 'todo', href: '/templates' };
}

const WISSEN: BestandteilSchluessel = 'wissen';

/**
 * **Who is Knowledge released to?** (ADR 0453). Knowledge comes with
 * the version (ADR 0451), and the reconciliation assigns no role — on a fresh instance only
 * instance admins see it. Who sees Knowledge is decided by the operator (E3); there is therefore no
 * release for everyone. So that they are not left in the dark, it says so here: `warn` as long as nobody
 * besides instance admins has a role — a **warning, not an open item** (does not count in
 * `openCount`, no banner on the start screen), with a jump to the roles of Knowledge.
 *
 * Counted are people with a role (`application_user_role`, the same view as
 * `zugaenglicheAppIds`), **without the instance admins that can be recognized**: local accounts with
 * admin right (`user_account.is_admin`) and names that an active provider already treats as admin without groups
 * (`currentPrivileges` — the dev login `admin`, ADR 0163/0171). An admin who is one only through a
 * group from OIDC/LDAP is stored nowhere by the server — for that the step excludes the **asker**
 * if they are admin (ADR 0455): the common case "the one admin entered themselves"
 * would otherwise make the hint wrongly disappear. Other group admins still count as a person.
 * If Knowledge is missing (reconciliation off or failed), the step is dropped — the operations check
 * reports that (`bestandteile`).
 */
export async function wissenStep(fragender?: Fragender): Promise<SetupStep | null> {
  const res = await pool.query<{ slug: string; personen: string[] | null }>(
    `SELECT a.slug,
            ARRAY(SELECT DISTINCT r.username
                    FROM app.application_user_role r
                   WHERE r.app_id = a.id
                     AND NOT EXISTS (SELECT 1 FROM app.user_account k
                                      WHERE lower(k.login) = lower(r.username) AND k.is_admin)
                   ORDER BY r.username) AS personen
       FROM app.application a
      WHERE a.system_key = $1 AND a.is_active = true`,
    [WISSEN]
  );
  const zeile = res.rows[0];
  if (!zeile?.slug) return null;
  const anbieter = getActiveAuthProviders();
  const istAdmin = (username: string) =>
    anbieter.some(
      ({ provider }) => provider?.currentPrivileges?.({ username, groups: [] }).isAdmin === true
    );
  const ich = fragender?.isAdmin ? fragender.username.toLowerCase() : null;
  const personen = (zeile.personen ?? []).filter(
    (name) => !istAdmin(name) && name.toLowerCase() !== ich
  );
  return personen.length > 0
    ? { key: 'wissen', status: 'ok', detail: String(personen.length) }
    : { key: 'wissen', status: 'warn', href: `/${zeile.slug}/admin/access?tab=roles` };
}

/** Who queries the status — only the request (`req.auth`) knows their admin property, not the DB. */
export interface Fragender {
  username: string;
  isAdmin: boolean;
}

export async function getSetupStatus(fragender?: Fragender): Promise<SetupStatus> {
  const [llm, backup, alerts, firstApp, wissen, core] = await Promise.all([
    llmStep(),
    backupStep(),
    alertsStep(),
    firstAppStep(),
    wissenStep(fragender),
    coreStatus(),
  ]);
  // The two Core steps sit next to the language model: they are its continuation, not operations.
  const coreSteps = [identityStep(core), embedderStep(core)].filter(
    (s): s is SetupStep => s !== null
  );
  const steps = [
    llm,
    ...coreSteps,
    authStep(),
    backup,
    alerts,
    firstApp,
    ...(wissen ? [wissen] : []),
  ];
  const openCount = steps.filter((s) => s.status === 'todo').length;
  // `warn` does not count as open: a dev login in an evaluation environment is a deliberate
  // choice, not a forgotten step — the assistant should not nag there permanently.
  return { steps, openCount, complete: openCount === 0 };
}

/** For diagnosis only: the environment in which the steps above were assessed. */
export function setupEnvironment(): { suiteVersion: string } {
  return { suiteVersion: config.suiteVersion };
}
