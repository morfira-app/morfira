import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { coreFehler, zugang } from './context.js';
import { assertNoteInNotebook, type NotebookCall } from './notebook.js';

/**
 * Restructuring in the notebook (ADR 0505, Core ADR-079):
 * merge one page into another, move a section out as its own page.
 *
 * A **facade**: Core rewrites text, references and attachments and checks the permissions. Here the
 * **scope** of the element applies: both pages must be visible in this notebook
 * (`assertNoteInNotebook` — outside it 404, like an invisible one). The extracted page is created in the
 * folder of the source, i.e. in the scope.
 *
 * Extracting not at the place of work (ADR 0384): the new page would not carry the anchor of the record
 * and would disappear from this notebook.
 */

export interface MergeResult {
  noteId: string;
  movedAttachments: number;
  keptAttachments: string[];
  droppedProperties: string[];
  sourceInTrash: string;
}

export interface ExtractResult {
  noteId: string;
  title: string;
  attachmentsCopied: number;
  retargeted: number;
}

const ID = /^[0-9a-f-]{36}$/i;

function texte(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
}

async function core(
  call: NotebookCall,
  path: string,
  body: unknown,
  fallback: string,
  ok: number
): Promise<Record<string, unknown>> {
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(call.appId, z.connectorId, {
    method: 'POST',
    path,
    body,
    headers: endUserHeaders(),
  });
  if (res.status !== ok) throw coreFehler(res.status, res.data, fallback);
  return (res.data ?? {}) as Record<string, unknown>;
}

export async function mergeNotebookNotes(
  call: NotebookCall,
  targetId: string,
  input: { sourceId: string; targetVersion?: number; sourceVersion?: number }
): Promise<MergeResult> {
  if (!ID.test(input.sourceId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid note id');
  if (input.sourceId === targetId) {
    throw new AppError(400, 'BAD_REQUEST', 'A page cannot be merged into itself');
  }
  // Both in the scope — otherwise the page does not exist here.
  await assertNoteInNotebook(call, targetId);
  await assertNoteInNotebook(call, input.sourceId);
  const data = await core(
    call,
    `/api/v1/notes/${targetId}/merge`,
    {
      source_id: input.sourceId,
      ...(input.targetVersion !== undefined ? { target_version: input.targetVersion } : {}),
      ...(input.sourceVersion !== undefined ? { source_version: input.sourceVersion } : {}),
    },
    'Die Seiten konnten nicht zusammengeführt werden',
    200
  );
  return {
    noteId: targetId,
    movedAttachments: typeof data['moved_attachments'] === 'number' ? data['moved_attachments'] : 0,
    keptAttachments: texte(data['kept_attachments']),
    droppedProperties: texte(data['dropped_properties']),
    sourceInTrash: String(data['source_in_trash'] ?? ''),
  };
}

export async function extractNotebookSection(
  call: NotebookCall,
  noteId: string,
  input: { heading: string; occurrence?: number; title?: string; version?: number }
): Promise<ExtractResult> {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'A notebook of a record cannot extract a section');
  }
  await assertNoteInNotebook(call, noteId);
  const data = await core(
    call,
    `/api/v1/notes/${noteId}/extract`,
    {
      heading: input.heading,
      ...(input.occurrence !== undefined ? { occurrence: input.occurrence } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.version !== undefined ? { version: input.version } : {}),
    },
    'Der Abschnitt konnte nicht ausgelagert werden',
    201
  );
  const note = (data['note'] ?? {}) as Record<string, unknown>;
  return {
    noteId: String(note['id'] ?? ''),
    title: String(note['title'] ?? ''),
    attachmentsCopied:
      typeof data['attachments_copied'] === 'number' ? data['attachments_copied'] : 0,
    retargeted: typeof data['retargeted'] === 'number' ? data['retargeted'] : 0,
  };
}
