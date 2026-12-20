/**
 * Pure logic of the "Meine Aufgaben" (My tasks) element (ADR 0416), tested: where an entry leads.
 */

/** An entry, as `GET /api/apps/:appId/tasks` returns it. */
export interface TaskItem {
  runId: number;
  workflowId: number;
  workflowName: string;
  nodeId: string;
  type: 'approval' | 'user_interaction' | string;
  label: string;
  message: string | null;
  pageSlug: string | null;
  assignTo: { kind: 'user' | 'group'; value: string } | null;
  startedBy: string | null;
  waitingSince: string | null;
  /** Deadline and takeover (ADR 0417). */
  dueAt?: string | null;
  overdue?: boolean;
  claimedBy?: string | null;
  canAct?: boolean;
  /** Record the run is bound to (ADR 0417). */
  subject?: { collection: string; collectionLabel?: string | null; recordKey: string } | null;
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * The address of the task: the page of the step, otherwise that of the element (task or approval),
 * always with `?runId=`. `null` if no page is known or a name does not look like a page name — the
 * list does not build an address from foreign characters.
 */
export function taskTarget(
  item: TaskItem,
  appSlug: string | undefined,
  cfg: { pageSlug?: string; approvalPageSlug?: string }
): string | null {
  const seite =
    item.pageSlug || (item.type === 'approval' ? cfg.approvalPageSlug : cfg.pageSlug) || '';
  if (!appSlug || !SLUG.test(appSlug) || !SLUG.test(seite)) return null;
  return `/${appSlug}/${seite}?runId=${item.runId}`;
}
