import type { NotebookComment } from '@morfira/zod-schemas';
import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders, getEndUser } from '../ai/end-user-context.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { coreFehler, zugang } from './context.js';
import { assertNoteInNotebook, type NotebookCall } from './notebook.js';

/**
 * Comments on text passages of a note (ADR 0521, Core ADR-088) — a facade over Core's
 * `…/notes/{id}/comments`, with the same connector and the same passed-on identity as
 * the notebook (ADR 0380, 0156).
 *
 * **Commenting is not writing to the note.** The facade therefore requires neither the
 * write permission of the page (ADR 0335) nor an element without `readOnly` — it checks only what reading
 * also checks: the element is on a visible page, and the note lies in its scope
 * (`assertNoteInNotebook`). Who may comment, change, resolve and delete is decided by Core
 * on the note ACL; its rejection is passed through (`coreFehler`).
 *
 * Without a signed-in human nothing works: Core demands an author, and without identity the
 * facade would speak as a nameless key.
 */

const COMMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Core's row in the shape of the facade (pure). */
export function kommentarAus(row: Record<string, unknown>): NotebookComment {
  return {
    id: String(row['id'] ?? ''),
    noteId: String(row['document_id'] ?? ''),
    author: String(row['author'] ?? ''),
    body: String(row['body'] ?? ''),
    quote: text(row['quote']),
    parentId: text(row['parent_id']),
    createdAt: String(row['created_at'] ?? ''),
    updatedAt: text(row['updated_at']),
    resolvedAt: text(row['resolved_at']),
    resolvedBy: text(row['resolved_by']),
    // If the statement is missing, “no” applies — the UI offers nothing that Core has not promised.
    canEdit: row['can_edit'] === true,
    canResolve: row['can_resolve'] === true,
  };
}

async function core(
  call: NotebookCall,
  init: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; body?: unknown },
  fallback: string,
  ok: readonly number[] = [200]
): Promise<unknown> {
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(call.appId, z.connectorId, {
    method: init.method ?? 'GET',
    path: init.path,
    ...(init.body !== undefined ? { body: init.body } : {}),
    headers: endUserHeaders(),
  });
  if (!ok.includes(res.status)) throw coreFehler(res.status, res.data, fallback);
  return res.data;
}

/**
 * Before every call, even the first look at the note: without a human no path to Core. Otherwise the
 * facade would speak with empty identity headers — and Core would show what is public.
 */
function verlangeMensch(): void {
  if (!getEndUser()) {
    throw new AppError(401, 'UNAUTHORIZED', 'Comments need a signed-in person');
  }
}

function pruefeKommentarId(commentId: string): void {
  if (!COMMENT_ID.test(commentId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid comment id');
}

/** The comments of a page, oldest first — the UI assembles conversations via `parentId`. */
export async function listNotebookComments(
  call: NotebookCall,
  noteId: string
): Promise<NotebookComment[]> {
  verlangeMensch();
  await assertNoteInNotebook(call, noteId);
  const data = await core(
    call,
    { path: `/api/v1/notes/${noteId}/comments` },
    'Kommentare konnten nicht geladen werden'
  );
  return (Array.isArray(data) ? (data as Record<string, unknown>[]) : []).map(kommentarAus);
}

export async function createNotebookComment(
  call: NotebookCall,
  noteId: string,
  input: { body: string; quote?: string | undefined; parentId?: string | undefined }
): Promise<NotebookComment> {
  verlangeMensch();
  await assertNoteInNotebook(call, noteId);
  const data = await core(
    call,
    {
      method: 'POST',
      path: `/api/v1/notes/${noteId}/comments`,
      body: {
        body: input.body,
        ...(input.quote ? { quote: input.quote } : {}),
        ...(input.parentId ? { parent_id: input.parentId } : {}),
      },
    },
    'Kommentar konnte nicht angelegt werden',
    [200, 201]
  );
  return kommentarAus((data ?? {}) as Record<string, unknown>);
}

export async function updateNotebookComment(
  call: NotebookCall,
  noteId: string,
  commentId: string,
  input: { body?: string | undefined; resolved?: boolean | undefined }
): Promise<NotebookComment> {
  verlangeMensch();
  pruefeKommentarId(commentId);
  await assertNoteInNotebook(call, noteId);
  const data = await core(
    call,
    {
      // Core knows no PATCH — there it is `PUT` with a partial body, as when saving a note.
      method: 'PUT',
      path: `/api/v1/notes/${noteId}/comments/${commentId}`,
      body: {
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
      },
    },
    'Kommentar konnte nicht geändert werden'
  );
  return kommentarAus((data ?? {}) as Record<string, unknown>);
}

export async function deleteNotebookComment(
  call: NotebookCall,
  noteId: string,
  commentId: string
): Promise<void> {
  verlangeMensch();
  pruefeKommentarId(commentId);
  await assertNoteInNotebook(call, noteId);
  await core(
    call,
    { method: 'DELETE', path: `/api/v1/notes/${noteId}/comments/${commentId}` },
    'Kommentar konnte nicht gelöscht werden',
    [200, 204]
  );
}
