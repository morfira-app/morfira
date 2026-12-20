import { resolveTokens } from '@morfira/token-resolver';
import type { ContextTree } from '@morfira/types';
import type { WorkflowAssignTo } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { sendToUser } from '../sse-manager.js';

/**
 * A task notifies the assignees (ADR 0416).
 *
 * Until now nobody learned that a run was waiting for them — unless the builder put a `notify` step
 * in front themselves. Now every wait point with `assignTo` notifies on its own: the person, or the
 * members of the like-named **role** of the app (ADR 0329). Groups of an identity provider have no
 * member list here; they find the task in "My tasks".
 *
 * A notification belongs to an app. A workflow has none — it is reported in every app that includes
 * it; whoever is in several gets the notification once (in the first app).
 */

/** Elements with which an app includes a workflow (as in `app-scope.ts`). */
const EINBINDENDE = ['workflow-trigger', 'workflow-status', 'task-list'];

interface AppZeile {
  id: number;
  slug: string;
}

async function appsMitWorkflow(workflowId: number): Promise<AppZeile[]> {
  const { rows } = await pool.query<AppZeile>(
    `SELECT DISTINCT a.id, a.slug
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
       JOIN app.application a ON a.id = p.app_id
      WHERE e.element_type = ANY($2::text[])
        AND (e.config->>'workflowId' = $1::text
             OR (jsonb_typeof(e.config->'workflowIds') = 'array'
                 AND e.config->'workflowIds' @> to_jsonb($1::int)))
      ORDER BY a.id`,
    [workflowId, EINBINDENDE]
  );
  return rows;
}

async function mitgliederDerFachrolle(appId: number, rolle: string): Promise<string[]> {
  const { rows } = await pool.query<{ principal: string }>(
    `SELECT m.principal FROM app.app_role r
       JOIN app.app_role_member m ON m.role_id = r.id
      WHERE r.app_id = $1 AND r.name = $2 AND m.kind = 'person'`,
    [appId, rolle]
  );
  return rows.map((r) => r.principal);
}

export async function aufgabeMelden(input: {
  runId: number;
  workflowId: number;
  node: Record<string, unknown>;
  context: ContextTree;
  /** Reminder after an expired deadline (ADR 0417) instead of the first notification. */
  ueberfaellig?: boolean;
}): Promise<number> {
  const assignTo = input.node['assignTo'] as WorkflowAssignTo | undefined;
  if (!assignTo?.value) return 0;
  const apps = await appsMitWorkflow(input.workflowId);
  if (apps.length === 0) return 0;

  const name =
    (typeof input.node['name'] === 'string' && input.node['name']) ||
    (input.node['type'] === 'approval' ? 'Freigabe' : 'Aufgabe');
  const title = input.ueberfaellig ? `Überfällig: ${name}` : `Neue Aufgabe: ${name}`;
  const message =
    typeof input.node['message'] === 'string' && input.node['message']
      ? resolveTokens(input.node['message'], input.context, false, { fehlendesBlattLeer: true })
      : null;
  const pageSlug = typeof input.node['pageSlug'] === 'string' ? input.node['pageSlug'] : '';

  const gemeldet = new Set<string>();
  for (const app of apps) {
    const empfaenger =
      assignTo.kind === 'user'
        ? [assignTo.value]
        : await mitgliederDerFachrolle(app.id, assignTo.value);
    for (const wer of empfaenger) {
      if (gemeldet.has(wer)) continue;
      gemeldet.add(wer);
      const url = pageSlug ? `/${app.slug}/${pageSlug}?runId=${input.runId}` : null;
      const payload = { runId: input.runId, ...(url ? { url } : {}) };
      const note = await pool.query<{ id: number; created_at: Date }>(
        `INSERT INTO app.application_notification (app_id, recipient, level, title, body, payload)
         VALUES ($1, $2, $6, $3, $4, $5) RETURNING id, created_at`,
        [
          app.id,
          wer,
          title,
          message,
          JSON.stringify(payload),
          input.ueberfaellig ? 'warning' : 'info',
        ]
      );
      sendToUser(wer, 'notification', {
        id: note.rows[0]!.id,
        appId: app.id,
        level: input.ueberfaellig ? 'warning' : 'info',
        title,
        createdAt: new Date(note.rows[0]!.created_at).toISOString(),
        ...(message ? { body: message } : {}),
        ...(url ? { url } : {}),
      });
    }
  }
  return gemeldet.size;
}
