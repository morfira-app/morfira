import type { WorkflowAssignTo } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { appWorkflowIds } from './app-scope.js';
import { restoreAppVersion } from './app-versioning.js';
import { sichtbareSeiten } from './seitenrecht/sichtbar.js';
import { offeneVorlagen, type Vorlage } from './vorlagen.js';
import { actingUserInApp, meineAufgaben, type MeineAufgabe } from './workflows/meine-aufgaben.js';
import { canActOnStep } from './workflows/assignment.js';
import { resumeWorkflowRun } from './workflows/engine.js';

/**
 * **Shared oversight** (ADR 0424): one answer to “What have
 * agents done in my name, and what is waiting for me?” — across all apps.
 *
 * Until now what is waiting was shown per app and only where an element displays it (`task-list`,
 * `approval-inbox`); live, one of eight apps had that. And since A11 every run carries the person
 * who vouches for it — but every list filtered by whoever executed.
 *
 * **No new permission rule.** The view calls, per app, the functions that already decide today what
 * someone sees: `offeneVorlagen` (E11 from ADR 0422), `meineAufgaben` with the workflows of the pages
 * that the person sees (ADR 0416). It collects, it extends nothing — with one exception, which the
 * assignment itself states: a task that is assigned to a person **by name** is seen by
 * them even if no page of any of their apps embeds the workflow (S6).
 */

/** Who is asking — like `req.auth`. */
export interface Aufseher {
  username: string;
  roles: string[];
  isAdmin: boolean;
}

export interface AppWartet {
  appId: number;
  slug: string;
  name: string;
  vorlagen: Vorlage[];
  aufgaben: MeineAufgabe[];
}

export interface Wartet {
  apps: AppWartet[];
  /** Tasks assigned to me by name that none of my apps shows (S6). */
  zugewiesen: MeineAufgabe[];
  anzahl: number;
}

/** At most this many tasks per app — the view is an overview, the app remains the place of work. */
const AUFGABEN_JE_APP = 50;

/** The apps in which the person has a role; a global admin sees every one (like `roleAllows`). */
export async function appsDerPerson(
  auth: Aufseher
): Promise<Array<{ id: number; slug: string; name: string; schema: string }>> {
  // `schema`: the app's database schema — “Heute” (Today) recognizes its tables in queries by it (ADR 0556).
  const { rows } = auth.isAdmin
    ? await pool.query<{ id: number; slug: string; name: string; schema: string }>(
        'SELECT id, slug, name, db_schema AS schema FROM app.application ORDER BY name'
      )
    : await pool.query<{ id: number; slug: string; name: string; schema: string }>(
        `SELECT a.id, a.slug, a.name, a.db_schema AS schema FROM app.application a
          WHERE EXISTS (SELECT 1 FROM app.application_user_role r
                         WHERE r.app_id = a.id AND r.username = $1)
          ORDER BY a.name`,
        [auth.username]
      );
  return rows;
}

/** “Waiting for me”: templates and tasks per app, plus those assigned by name without an app. */
export async function wartetAufMich(auth: Aufseher): Promise<Wartet> {
  const apps: AppWartet[] = [];
  const gesehen = new Set<number>();
  for (const app of await appsDerPerson(auth)) {
    const sicht = await sichtbareSeiten(app.id, auth);
    const [vorlagen, aufgaben] = await Promise.all([
      offeneVorlagen(app.id, auth),
      appWorkflowIds(app.id, sicht).then(async (ids) =>
        meineAufgaben(ids, await actingUserInApp(auth, app.id), AUFGABEN_JE_APP)
      ),
    ]);
    // A workflow can be in several apps — a task appears only once, at the first one.
    const neu = aufgaben.filter((a) => !gesehen.has(a.runId));
    for (const a of neu) gesehen.add(a.runId);
    if (vorlagen.length > 0 || neu.length > 0) {
      apps.push({ appId: app.id, slug: app.slug, name: app.name, vorlagen, aufgaben: neu });
    }
  }
  // S6: assigned by name, but shown in no app. Never computed as admin — `canActOnStep`
  // would otherwise let an admin see every task of the instance.
  const zugewiesen = (
    await meineAufgaben(
      null,
      { username: auth.username, roles: auth.roles, isAdmin: false },
      AUFGABEN_JE_APP
    )
  ).filter((a) => namentlich(a.assignTo, auth.username) && !gesehen.has(a.runId));
  const anzahl =
    apps.reduce((n, a) => n + a.vorlagen.length + a.aufgaben.length, 0) + zugewiesen.length;
  return { apps, zugewiesen, anzahl };
}

function namentlich(assignTo: WorkflowAssignTo | null, username: string): boolean {
  return assignTo?.kind === 'user' && assignTo.value === username;
}

// ── „In meinem Namen“ ─────────────────────────────────────────────────────────────────────────

export interface LaufInMeinemNamen {
  runId: number;
  appId: number | null;
  appName: string | null;
  appSlug: string | null;
  /** `builder` · `assistant` · `mcp` · … — welcher Agent. */
  kind: string;
  /** Who executed: the person themselves or `mcp:<access>#<id>`. */
  ausfuehrend: string;
  verantwortlich: string | null;
  startedAt: string;
  finishedAt: string | null;
  stopReason: string | null;
  /** For MCP: the tool called. The view never shows the wording of a question (ADR 0102). */
  werkzeug: string | null;
  /** How many records the run changed — 0 means: only read or built. */
  datensaetze: number;
  /**
   * A build run with a checkpoint (ADR 0041, 0427): the version of the app before the run — `null` if the
   * run built nothing or the version no longer exists.
   */
  checkpointVersion: number | null;
  /** A build from outside via MCP (ADR 0427) — `ausfuehrend` is then the person, their agent built it. */
  vonAussen: boolean;
  /** For a build from outside: what changed (the diff in one line). */
  zusammenfassung: string | null;
  /** May this person jump back to the earlier state? Only an admin, only with a checkpoint (ADR 0427). */
  kannZurueckspringen: boolean;
}

/** This is how the task of a build from outside begins (`services/mcp-bau.ts`). */
export const BAU_VON_AUSSEN_PROMPT = 'Bau von außen über MCP';

export const AUFSICHT_TAGE_VORGABE = 7;
export const AUFSICHT_TAGE_HOECHSTENS = 30;

/**
 * Runs of all agents that the person vouches for (`ai_run.verantwortlich`, ADR 0420), of the last
 * `tage` days. An admin can see the whole instance with `alle`.
 */
export async function inMeinemNamen(
  auth: Aufseher,
  opts: { tage?: number; alle?: boolean } = {}
): Promise<LaufInMeinemNamen[]> {
  const tage = Math.min(
    Math.max(Math.floor(opts.tage ?? AUFSICHT_TAGE_VORGABE), 1),
    AUFSICHT_TAGE_HOECHSTENS
  );
  const alle = opts.alle === true && auth.isAdmin;
  const { rows } = await pool.query(
    `SELECT r.id, r.app_id, a.name AS app_name, a.slug AS app_slug, r.kind, r.username,
            r.verantwortlich, r.started_at, r.finished_at, r.stop_reason,
            CASE WHEN r.kind = 'mcp' THEN r.tool_calls->0->>'name' END AS werkzeug,
            v.version AS checkpoint_version,
            (r.kind = 'builder' AND r.prompt LIKE $3 || '%') AS von_aussen,
            CASE WHEN r.kind = 'builder' AND r.prompt LIKE $3 || '%' THEN left(r.reply, 400) END
              AS zusammenfassung,
            (SELECT count(DISTINCT (h.collection, h.record_key))
               FROM app.application_record_history h WHERE h.run_id = r.id) AS datensaetze
       FROM app.ai_run r
       LEFT JOIN app.application a ON a.id = r.app_id
       LEFT JOIN app.application_version v ON v.id = r.checkpoint_id AND v.app_id = r.app_id
      WHERE r.started_at > now() - make_interval(days => $2)
        AND ($1::text IS NULL OR r.verantwortlich = $1)
      ORDER BY r.id DESC
      LIMIT 200`,
    [alle ? null : auth.username, tage, BAU_VON_AUSSEN_PROMPT]
  );
  return rows.map((r) => ({
    runId: r['id'] as number,
    appId: (r['app_id'] as number | null) ?? null,
    appName: (r['app_name'] as string | null) ?? null,
    appSlug: (r['app_slug'] as string | null) ?? null,
    kind: r['kind'] as string,
    ausfuehrend: r['username'] as string,
    verantwortlich: (r['verantwortlich'] as string | null) ?? null,
    startedAt: new Date(r['started_at'] as Date).toISOString(),
    finishedAt: r['finished_at'] ? new Date(r['finished_at'] as Date).toISOString() : null,
    stopReason: (r['stop_reason'] as string | null) ?? null,
    werkzeug: (r['werkzeug'] as string | null) ?? null,
    datensaetze: Number(r['datensaetze'] ?? 0),
    checkpointVersion: (r['checkpoint_version'] as number | null) ?? null,
    vonAussen: r['von_aussen'] === true,
    zusammenfassung: (r['zusammenfassung'] as string | null) ?? null,
    kannZurueckspringen: auth.isAdmin && r['checkpoint_version'] != null,
  }));
}

/**
 * May this person undo the run (E22)? Whoever vouches for it — and an admin any. A
 * foreign run answers like a nonexistent one.
 */
export async function ruecknahmeErlaubt(runId: number, auth: Aufseher): Promise<boolean> {
  const { rows } = await pool.query(
    'SELECT 1 FROM app.ai_run WHERE id = $1 AND ($2::text IS NULL OR verantwortlich = $2)',
    [runId, auth.isAdmin ? null : auth.username]
  );
  return rows.length > 0;
}

// ── To the earlier state: a build run as a whole back (ADR 0427, E34) ────────────────────────

/**
 * Jumps the app of a build run back to its checkpoint — the state **before** the run. Only an
 * admin (a jump back replaces the whole app configuration, as in the version list), only a run with a
 * checkpoint. The current state is saved beforehand as a backup version, so the jump back is also
 * reversible; if it costs values, `restoreAppVersion` refuses without `confirmLoss` (ADR 0212).
 */
export async function zumStandVorher(
  runId: number,
  auth: Aufseher,
  opts: { keepTitle: string; confirmLoss: boolean }
): Promise<{ appId: number; restoredFrom: number; safetyVersion?: number }> {
  if (!auth.isAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only an admin can roll back to the earlier state.'
    ).withMessageKey('serverErrors.aufsicht.rollbackAdminOnly');
  }
  const r = (
    await pool.query<{ app_id: number | null; checkpoint_id: number | null }>(
      `SELECT r.app_id, r.checkpoint_id FROM app.ai_run r
        WHERE r.id = $1 AND r.kind = 'builder'`,
      [runId]
    )
  ).rows[0];
  if (!r || r.app_id == null || r.checkpoint_id == null) {
    throw new AppError(404, 'NOT_FOUND', 'This run has no earlier state.').withMessageKey(
      'serverErrors.aufsicht.noEarlierState'
    );
  }
  const erg = await restoreAppVersion(
    r.app_id,
    r.checkpoint_id,
    auth.username,
    opts.keepTitle,
    opts.confirmLoss
  );
  return { appId: r.app_id, ...erg };
}

// ── S6: deciding an approval assigned by name ─────────────────────────────────────────────────

/**
 * Decides an approval that is assigned to the person **by name** — the path for S6, where no
 * page of their apps embeds the workflow and the app's route therefore does not apply. The same
 * rules as there: only `approval`, four-eyes rule, takeover, duty to give a reason; executed via
 * `resumeWorkflowRun`. Tasks with inputs (`user_interaction`) remain reserved for the page.
 */
export async function zugewieseneFreigabeEntscheiden(
  runId: number,
  auth: Aufseher,
  decision: 'approved' | 'rejected',
  kommentar: string
): Promise<{ status: string }> {
  const { rows } = await pool.query(
    `SELECT r.status, r.started_by, r.resume_state, COALESCE(r.config, w.config) AS config
       FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id WHERE r.id = $1`,
    [runId]
  );
  const r = rows[0];
  const state = (r?.['resume_state'] ?? null) as {
    pausedNodeId?: string;
    pausedNodeType?: string;
    claim?: { by?: string };
  } | null;
  const nodes = ((r?.['config'] as { nodes?: unknown } | null)?.nodes ?? []) as Array<
    Record<string, unknown>
  >;
  const node = Array.isArray(nodes)
    ? nodes.find((n) => String(n['id']) === state?.pausedNodeId)
    : undefined;
  const assignTo = (node?.['assignTo'] as WorkflowAssignTo | undefined) ?? null;
  const startedBy = (r?.['started_by'] as string | null) ?? null;
  // Not waiting, no approval or not assigned to me by name: like a foreign run (404).
  if (
    !r ||
    r['status'] !== 'waiting' ||
    state?.pausedNodeType !== 'approval' ||
    !node ||
    !namentlich(assignTo, auth.username)
  ) {
    throw new AppError(404, 'RUN_NOT_FOUND', 'No approval assigned to you').withMessageKey(
      'serverErrors.aufsicht.noApprovalAssigned'
    );
  }
  const ich = { username: auth.username, roles: auth.roles, isAdmin: false };
  if (!canActOnStep(assignTo, ich, { notStarter: node['notStarter'] === true, startedBy })) {
    throw new AppError(403, 'FORBIDDEN', 'You are not allowed to decide this step');
  }
  if (state?.claim?.by && state.claim.by !== auth.username) {
    throw new AppError(409, 'CLAIMED', `This task is being worked on by ${state.claim.by}`);
  }
  const pflicht = node['requireComment'];
  if (!kommentar && (pflicht === 'always' || (pflicht === 'reject' && decision === 'rejected'))) {
    throw new AppError(400, 'COMMENT_REQUIRED', 'This decision needs a comment');
  }
  const result = await resumeWorkflowRun(
    runId,
    decision,
    auth.username,
    undefined,
    kommentar || undefined
  );
  return { status: result.status };
}
