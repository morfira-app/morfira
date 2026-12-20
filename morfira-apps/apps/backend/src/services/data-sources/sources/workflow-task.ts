import { assertWorkflowInApp } from '../../app-scope.js';
import { sichtbareSeiten } from '../../seitenrecht/sichtbar.js';
import { isTaskFileRef } from '@morfira/builder-shared';
import { loadWaitingTask, requireWaitingTask, taskView } from '../../workflows/aufgabe.js';
import { registerDataSourceType } from '../registry.js';

/**
 * `workflow-task`: a task's data as a data source.
 *
 * With it, **any** elements of a task page read the fields of the contract — text,
 * detail card, table, chart —, via the same tokens as any source
 * (`${page.elements.<ref>.value.<field>}`, ADR 0117). The run comes from the page parameter
 * (`runParam`, default `runId`); the permissions are checked by the same chain as the task's route: the run
 * belongs to the app (ADR 0165), and only the contract's fields are delivered.
 *
 * - without `field`: **one** row, one value per field (files as name, type, size and retrieval address);
 * - with `field` of a `rows` field: its rows.
 *
 * Without a run parameter it returns no row instead of an error — a task page that someone
 * opens without `?runId=` is empty, not broken.
 */
registerDataSourceType('workflow-task', async (dataSource, { context, isAdmin, collectDebug }) => {
  const param = typeof dataSource['runParam'] === 'string' ? dataSource['runParam'] : 'runId';
  const runId = Number(context.params[param]);
  const debug = (rows: unknown[], text: string) =>
    collectDebug
      ? { rows, debug: { text, values: [], durationMs: 0, rowCount: rows.length } }
      : { rows };
  if (!Number.isSafeInteger(runId) || runId <= 0) return debug([], `workflow-task: kein ${param}`);

  const appId = Number(context.app.APP_ID);
  const username = String(context.user.USERNAME ?? '');
  const roles = Array.isArray(context.user.ROLES) ? (context.user.ROLES as string[]) : [];
  const task = requireWaitingTask(await loadWaitingTask(runId));
  if (!isAdmin) {
    await assertWorkflowInApp(
      appId,
      task.workflowId,
      await sichtbareSeiten(appId, { isAdmin, username })
    );
  }
  const view = taskView(task, { username, roles, isAdmin });

  const field = typeof dataSource['field'] === 'string' ? dataSource['field'] : '';
  if (field) {
    const f = view.fields.find((x) => x.key === field && x.type === 'rows');
    return debug(
      Array.isArray(f?.value) ? (f.value as unknown[]) : [],
      `workflow-task ${runId}.${field}`
    );
  }
  const row: Record<string, unknown> = {};
  for (const f of view.fields) {
    if (f.type === 'rows') continue;
    row[f.key] = isTaskFileRef(f.value)
      ? {
          filename: f.value.filename,
          mimeType: f.value.mimeType,
          size: f.value.size,
          url: `/api/apps/${appId}/workflow-runs/${runId}/task/files/${f.value.fileRef}`,
        }
      : f.value;
  }
  return debug([row], `workflow-task ${runId}`);
});
