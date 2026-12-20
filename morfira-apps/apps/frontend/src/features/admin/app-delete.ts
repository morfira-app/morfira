import type { TFunction } from 'i18next';

import { ApiClientError } from '../../lib/api-client.js';

/**
 * Deleting an app with queries of other apps (ADR 0224): via a schema grant, a stored
 * query of another app can point to the tables of the app being deleted. The server names them in the
 * preview and deletes only with `foreignQueries=orphan`; the confirmation prompt here names app and query.
 */
export interface ForeignQuery {
  schema: string;
  name: string;
  appId: number | null;
  appName: string | null;
  /** Is there a stored query behind it? Otherwise a hand-created view. */
  saved: boolean;
}

/**
 * A reference of another app to a table of the one being deleted (ADR 0236): source, form,
 * write target, action or workflow that names it via a grant. It breaks after the deletion.
 */
export interface ForeignUsage {
  objectType: string;
  objectId: number;
  name: string;
  appId: number | null;
  appName?: string;
  pageName?: string;
}

/** The references from a 409 response of the deletion (empty if none are named). */
export function foreignUsagesOf(err: unknown): ForeignUsage[] {
  if (!(err instanceof ApiClientError) || err.status !== 409) return [];
  const details = err.details as { foreignUsages?: unknown } | undefined;
  return Array.isArray(details?.foreignUsages) ? (details.foreignUsages as ForeignUsage[]) : [];
}

/** The queries from a 409 response of the deletion — or `null` if the error is something else. */
export function foreignQueriesOf(err: unknown): ForeignQuery[] | null {
  if (!(err instanceof ApiClientError) || err.status !== 409) return null;
  const details = err.details as { foreignQueries?: unknown } | undefined;
  return Array.isArray(details?.foreignQueries) ? (details.foreignQueries as ForeignQuery[]) : null;
}

/** Text of the confirmation prompt: the deletion warning, below it — if present — queries and references. */
export function formatAppDeleteConfirm(
  name: string,
  foreign: ForeignQuery[],
  t: TFunction,
  usages: ForeignUsage[] = []
): string {
  const head = t('manageApps.deleteConfirm', { name });
  const parts = [head];
  if (foreign.length > 0) {
    const lines = foreign.map(
      (q) =>
        `• ${
          q.saved && q.appName
            ? t('manageApps.foreignQuery', { app: q.appName, name: q.name })
            : t('manageApps.foreignView', { schema: q.schema, name: q.name })
        }`
    );
    parts.push('', t('manageApps.deleteForeignQueries'), ...lines);
  }
  if (usages.length > 0) {
    const lines = usages.map(
      (u) =>
        `• ${t('manageApps.foreignUsage', {
          app: u.appName ?? t('usages.type_workflow'),
          type: t(`usages.type_${u.objectType}`, { defaultValue: u.objectType }),
          name: u.name,
        })}`
    );
    parts.push('', t('manageApps.deleteForeignUsages'), ...lines);
  }
  return parts.join('\n');
}
