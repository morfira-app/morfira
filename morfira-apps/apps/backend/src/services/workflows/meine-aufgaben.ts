import type { WorkflowAssignTo } from '@morfira/zod-schemas';
import { fehlerFuer, type SchrittFehlerInfo } from '../schritt-fehler.js';
import { pool } from '../../db/pool.js';
import { rollenDerPerson } from '../fachrollen.js';
import { canActOnStep, type ActingUser } from './assignment.js';
import { tabellenSchluessel, tabellenTitel } from './tabellen-titel.js';

/**
 * "My tasks" and the log for users (ADR 0416).
 */

/** Wait points that a human works on — like `USER_RESUMABLE` of the resume route. */
const MENSCH_WARTEPUNKTE = ['approval', 'user_interaction'];

/**
 * The actor **in an app**: their roles from the login plus their roles of this
 * app (ADR 0329). An assignment to a group thus also hits the role of the same name —
 * in an operation with local accounts it is the only group there is.
 */
export async function actingUserInApp(
  auth: { username: string; roles: string[]; isAdmin: boolean },
  appId: number
): Promise<ActingUser> {
  const fach = auth.isAdmin ? [] : await rollenDerPerson(appId, auth.username);
  return {
    username: auth.username,
    roles: [...new Set([...auth.roles, ...fach])],
    isAdmin: auth.isAdmin,
  };
}

export interface MeineAufgabe {
  runId: number;
  workflowId: number;
  workflowName: string;
  nodeId: string;
  type: string;
  label: string;
  message: string | null;
  pageSlug: string | null;
  assignTo: WorkflowAssignTo | null;
  startedBy: string | null;
  waitingSince: string | null;
  /** Deadline (ADR 0417) and whether it has passed. */
  dueAt: string | null;
  overdue: boolean;
  /** Taken over by — for a group task the others see who is working on it. */
  claimedBy: string | null;
  /** May the asker work on it now (not taken over by someone else)? */
  canAct: boolean;
  /** Record the run is bound to (ADR 0417). */
  subject: Bezug | null;
}

/**
 * Record reference of a run. `collectionLabel` is the title of the page that shows the table
 * (`tabellenTitel`), otherwise `null` — the UI then shows the technical name.
 */
export interface Bezug {
  collection: string;
  collectionLabel: string | null;
  recordKey: string;
}

/** The list reads at most this many waiting runs before it filters by assignment. */
const SCAN_LIMIT = 500;

/** The waiting tasks of the workflows `workflowIds` that `user` may work on, oldest first. */
export async function meineAufgaben(
  workflowIds: number[] | null,
  user: ActingUser,
  limit: number
): Promise<MeineAufgabe[]> {
  if (workflowIds && workflowIds.length === 0) return [];
  const { rows } = await pool.query(
    `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.started_by,
            COALESCE(r.config, w.config) AS config,
            r.resume_state->>'pausedNodeId' AS node_id,
            r.resume_state->>'pausedNodeType' AS node_type,
            s.output->>'message' AS message, s.started_at AS waiting_since,
            r.due_at, r.resume_state->'claim'->>'by' AS claimed_by,
            r.subject_app_id, r.subject_collection, r.subject_key
       FROM app.workflow_run r
       JOIN app.workflow w ON w.id = r.workflow_id
       LEFT JOIN LATERAL (
         SELECT output, started_at FROM app.workflow_run_step
          WHERE run_id = r.id AND status = 'waiting'
          ORDER BY step_index DESC LIMIT 1
       ) s ON true
      WHERE r.status = 'waiting'
        AND r.resume_state->>'pausedNodeType' = ANY($1::text[])
        AND ($2::int[] IS NULL OR r.workflow_id = ANY($2::int[]))
      ORDER BY s.started_at ASC NULLS LAST, r.id ASC
      LIMIT $3`,
    [MENSCH_WARTEPUNKTE, workflowIds, SCAN_LIMIT]
  );

  const out: MeineAufgabe[] = [];
  /** The table's app per entry — for `collectionLabel`, not part of the response. */
  const bezugApp = new Map<number, number>();
  for (const r of rows) {
    const nodes = ((r['config'] as { nodes?: unknown } | null)?.nodes ?? []) as Array<
      Record<string, unknown>
    >;
    const nodeId = String(r['node_id'] ?? '');
    const node = Array.isArray(nodes) ? nodes.find((n) => String(n['id']) === nodeId) : undefined;
    if (!node) continue; // wait point removed from the version — resuming ends it (ADR 0309)
    const assignTo = (node['assignTo'] as WorkflowAssignTo | undefined) ?? null;
    const startedBy = (r['started_by'] as string | null) ?? null;
    const zustaendig = canActOnStep(assignTo, user, {
      notStarter: node['notStarter'] === true,
      startedBy,
    });
    if (!zustaendig) continue;
    const claimedBy = (r['claimed_by'] as string | null) ?? null;
    const dueAt = r['due_at'] ? new Date(r['due_at'] as Date) : null;
    out.push({
      runId: r['id'] as number,
      workflowId: r['workflow_id'] as number,
      workflowName: r['workflow_name'] as string,
      nodeId,
      type: String(r['node_type']),
      label: (typeof node['name'] === 'string' && node['name']) || String(r['workflow_name']),
      message: (r['message'] as string | null) ?? null,
      pageSlug: typeof node['pageSlug'] === 'string' && node['pageSlug'] ? node['pageSlug'] : null,
      assignTo,
      startedBy,
      waitingSince: r['waiting_since'] ? new Date(r['waiting_since'] as Date).toISOString() : null,
      dueAt: dueAt ? dueAt.toISOString() : null,
      overdue: !!dueAt && dueAt.getTime() <= Date.now(),
      claimedBy,
      canAct: !claimedBy || claimedBy === user.username || user.isAdmin,
      subject: r['subject_key']
        ? {
            collection: String(r['subject_collection']),
            collectionLabel: null,
            recordKey: String(r['subject_key']),
          }
        : null,
    });
    if (r['subject_key']) bezugApp.set(out.length - 1, r['subject_app_id'] as number);
    if (out.length >= limit) break;
  }
  await bezugBenennen(out.map((a, i) => ({ bezug: a.subject, appId: bezugApp.get(i) })));
  return out;
}

export interface ProtokollSchritt {
  index: number;
  label: string;
  /** The step's own name, otherwise `null` (the UI then shows the step type). */
  name: string | null;
  type: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** The step's resolved `logText` template. */
  anzeige: string | null;
  decision: string | null;
  decidedBy: string | null;
  comment: string | null;
  /** Only the error message of a failed step, never its output. */
  error: string | null;
  /** Structured parts (ADR 0440) — for non-admins without the remote end's message. */
  errorInfo?: SchrittFehlerInfo;
}

export interface LaufProtokoll {
  runId: number;
  workflowName: string;
  status: string;
  startedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Record the run is bound to, and deadline of the wait point (ADR 0417). */
  subject: Bezug | null;
  dueAt: string | null;
  steps: ProtokollSchritt[];
  /** Changed records — table, key, kind and time, **without** content. */
  changedRecords: Array<{
    collection: string;
    /** Title of the table's page, otherwise `null` — like `Bezug.collectionLabel`. */
    collectionLabel: string | null;
    recordKey: string;
    action: string;
    changedAt: string;
  }>;
}

const iso = (v: unknown) => (v ? new Date(v as Date).toISOString() : null);

/** Enters `collectionLabel` into the references — one query for all (`tabellenTitel`). */
async function bezugBenennen(
  eintraege: Array<{ bezug: Bezug | null; appId: number | null | undefined }>
): Promise<void> {
  const mit = eintraege.filter(
    (e): e is { bezug: Bezug; appId: number } => !!e.bezug && typeof e.appId === 'number'
  );
  if (mit.length === 0) return;
  const titel = await tabellenTitel(
    mit.map((e) => ({ appId: e.appId, collection: e.bezug.collection }))
  );
  for (const e of mit) {
    e.bezug.collectionLabel = titel.get(tabellenSchluessel(e.appId, e.bezug.collection)) ?? null;
  }
}

/**
 * The log of a run for users: log lines, decisions with reasons, and which
 * records it changed. **No raw outputs, no variables** — only admins see those in
 * monitoring (ADR 0185/0414). The caller checks the app reference.
 */
export async function laufProtokoll(
  runId: number,
  /** Who is asking: non-admins never see the remote end's message (ADR 0440). */
  isAdmin = false
): Promise<LaufProtokoll | null> {
  const [run, steps, records] = await Promise.all([
    pool.query(
      `SELECT r.id, r.status, r.started_by, r.started_at, r.finished_at, r.due_at,
              r.subject_app_id, r.subject_collection, r.subject_key, w.name, COALESCE(r.config, w.config) AS config
         FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id WHERE r.id = $1`,
      [runId]
    ),
    pool.query(
      `SELECT step_index, step_type, node_id, status, started_at, finished_at, anzeige, error, error_info,
              output->>'decision' AS decision, output->>'decidedBy' AS decided_by,
              output->>'comment' AS comment
         FROM app.workflow_run_step WHERE run_id = $1 ORDER BY step_index`,
      [runId]
    ),
    pool.query(
      `SELECT app_id, collection, record_key, action, changed_at FROM app.application_record_history
        WHERE workflow_run_id = $1 ORDER BY id LIMIT 200`,
      [runId]
    ),
  ]);
  const r = run.rows[0];
  if (!r) return null;
  const nodes = ((r['config'] as { nodes?: unknown } | null)?.nodes ?? []) as Array<
    Record<string, unknown>
  >;
  const eigenerName = (id: unknown): string | null => {
    const n = Array.isArray(nodes) ? nodes.find((x) => String(x['id']) === String(id)) : undefined;
    return (typeof n?.['name'] === 'string' && n['name']) || null;
  };
  const subject: Bezug | null = r['subject_key']
    ? {
        collection: String(r['subject_collection']),
        collectionLabel: null,
        recordKey: String(r['subject_key']),
      }
    : null;
  const titel = await tabellenTitel([
    ...(subject && typeof r['subject_app_id'] === 'number'
      ? [{ appId: r['subject_app_id'] as number, collection: subject.collection }]
      : []),
    ...records.rows.map((x) => ({
      appId: x['app_id'] as number,
      collection: x['collection'] as string,
    })),
  ]);
  if (subject && typeof r['subject_app_id'] === 'number') {
    subject.collectionLabel =
      titel.get(tabellenSchluessel(r['subject_app_id'] as number, subject.collection)) ?? null;
  }
  return {
    runId,
    workflowName: r['name'] as string,
    status: r['status'] as string,
    startedBy: (r['started_by'] as string | null) ?? null,
    startedAt: iso(r['started_at']),
    finishedAt: iso(r['finished_at']),
    subject,
    dueAt: iso(r['due_at']),
    steps: steps.rows.map((s) => ({
      index: s['step_index'] as number,
      label: eigenerName(s['node_id']) || (s['step_type'] as string),
      name: eigenerName(s['node_id']),
      type: s['step_type'] as string,
      status: s['status'] as string,
      startedAt: iso(s['started_at']),
      finishedAt: iso(s['finished_at']),
      anzeige: (s['anzeige'] as string | null) ?? null,
      decision: (s['decision'] as string | null) ?? null,
      decidedBy: (s['decided_by'] as string | null) ?? null,
      comment: (s['comment'] as string | null) ?? null,
      ...fehlerFuer(
        (s['error'] as string | null) ?? null,
        s['error_info'] as SchrittFehlerInfo | null,
        isAdmin
      ),
    })),
    changedRecords: records.rows.map((x) => ({
      collection: x['collection'] as string,
      collectionLabel:
        titel.get(tabellenSchluessel(x['app_id'] as number, x['collection'] as string)) ?? null,
      recordKey: x['record_key'] as string,
      action: x['action'] as string,
      changedAt: iso(x['changed_at']) ?? '',
    })),
  };
}
