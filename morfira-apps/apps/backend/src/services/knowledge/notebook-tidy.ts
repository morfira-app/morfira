import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { coreFehler, zugang } from './context.js';
import { folderInScope, type NotebookCall } from './notebook.js';

/**
 * Tidying up in the notebook (ADR 0504, Core ADR-078): managing
 * tags and the same change on several pages.
 *
 * A **facade** like the notebook: Core changes the text of each note via its normal route and
 * checks the permissions per note. The **scope** of the element is added here — Core gets it with
 * every call (`folder` or `scope`) and touches nothing outside. A target when moving
 * applies relative to the scope, as when creating.
 *
 * Not at the place of work (ADR 0384): there the notebook shows pages of a record, not a folder —
 * a scope that Core could check does not exist there.
 */

export interface TagCount {
  tag: string;
  count: number;
}

export interface TidyFailure {
  id: string;
  title: string | null;
  code: string;
  message: string;
}

export interface TagSweep {
  changed: number;
  remaining: number;
  failed: TidyFailure[];
}

export interface BulkResult {
  done: string[];
  failed: TidyFailure[];
}

export type BulkAction = 'move' | 'delete' | 'tag_add' | 'tag_remove' | 'steward';

function nurOhneAnker(call: NotebookCall): void {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'Tidying is not available in a notebook of a record');
  }
}

async function core(
  call: NotebookCall,
  init: { method?: 'GET' | 'POST'; path: string; body?: unknown },
  fallback: string
): Promise<unknown> {
  nurOhneAnker(call);
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(call.appId, z.connectorId, {
    method: init.method ?? 'GET',
    path: init.path.replace('{collection}', encodeURIComponent(z.collection)),
    ...(init.body !== undefined
      ? { body: { collection: z.collection, ...(init.body as object) } }
      : {}),
    headers: endUserHeaders(),
  });
  if (res.status !== 200) throw coreFehler(res.status, res.data, fallback);
  return res.data;
}

function fehlschlaege(raw: unknown): TidyFailure[] {
  return (Array.isArray(raw) ? raw : []).map((f: Record<string, unknown>) => ({
    id: String(f['id'] ?? ''),
    title: typeof f['title'] === 'string' ? f['title'] : null,
    code: String(f['code'] ?? 'ERROR'),
    message: String(f['message'] ?? ''),
  }));
}

function zahl(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

function sweep(raw: unknown): TagSweep {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    changed: zahl(r['changed']),
    remaining: zahl(r['remaining']),
    failed: fehlschlaege(r['failed']),
  };
}

const bereich = (call: NotebookCall) =>
  call.scope ? `&folder=${encodeURIComponent(call.scope)}` : '';

/** The tags in the scope with the number of their pages. */
export async function notebookTags(call: NotebookCall): Promise<TagCount[]> {
  const data = await core(
    call,
    { path: `/api/v1/notes/tags?collection={collection}${bereich(call)}` },
    'Schlagworte konnten nicht geladen werden'
  );
  return (Array.isArray(data) ? data : []).map((t: Record<string, unknown>) => ({
    tag: String(t['tag'] ?? ''),
    count: zahl(t['count']),
  }));
}

/** Rename a tag in the scope (one portion; `remaining` > 0 means: once more). */
export async function renameNotebookTag(
  call: NotebookCall,
  oldTag: string,
  newTag: string
): Promise<TagSweep> {
  return sweep(
    await core(
      call,
      {
        method: 'POST',
        path: '/api/v1/notes/tags/rename',
        body: { old: oldTag, new: newTag, folder: call.scope ?? null },
      },
      'Schlagwort konnte nicht umbenannt werden'
    )
  );
}

/** Remove a tag in the scope (one portion). */
export async function removeNotebookTag(call: NotebookCall, tag: string): Promise<TagSweep> {
  return sweep(
    await core(
      call,
      {
        method: 'POST',
        path: '/api/v1/notes/tags/remove',
        body: { tag, folder: call.scope ?? null },
      },
      'Schlagwort konnte nicht entfernt werden'
    )
  );
}

/** The same change on several pages — only in the scope, target relative to the scope. */
export async function bulkNotebook(
  call: NotebookCall,
  input: {
    ids: string[];
    action: BulkAction;
    folder?: string;
    tag?: string;
    stewardUser?: string;
    stewardGroup?: string;
  }
): Promise<BulkResult> {
  const ziel =
    input.action === 'move' ? (folderInScope(input.folder ?? '', call.scope) ?? '') : undefined;
  const data = (await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/bulk',
      body: {
        ids: input.ids,
        action: input.action,
        ...(ziel !== undefined ? { folder: ziel } : {}),
        ...(input.tag !== undefined ? { tag: input.tag } : {}),
        ...(input.stewardUser ? { steward_user: input.stewardUser } : {}),
        ...(input.stewardGroup ? { steward_group: input.stewardGroup } : {}),
        scope: call.scope ?? null,
      },
    },
    'Die Änderung konnte nicht ausgeführt werden'
  )) as Record<string, unknown> | null;
  return {
    done: Array.isArray(data?.['done']) ? (data['done'] as unknown[]).map(String) : [],
    failed: fehlschlaege(data?.['failed']),
  };
}
