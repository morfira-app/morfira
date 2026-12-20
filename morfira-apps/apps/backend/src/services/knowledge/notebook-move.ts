import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { coreFehler, zugang } from './context.js';
import {
  assertNoteInNotebook,
  listNotebook,
  normalizeFolder,
  type NotebookCall,
} from './notebook.js';

/**
 * Move a page into another scope (ADR 0506, Core ADR-080).
 *
 * **The configuration of the app is the permission** (ADR 0166): only the scopes that
 * the app builder enters in `WISSEN_ZIELBEREICHE` are allowed — an app otherwise knows only its own. Core
 * additionally checks the write permission on the page. Without an entry there is no target and no
 * menu item.
 *
 * What points into nothing afterwards is stated by Core beforehand (`preview`). Notes that refer to the page and
 * lie outside the scope of this notebook are only counted — the notebook names no
 * titles that it does not show itself.
 */

export const WISSEN_ZIELBEREICHE_VAR = 'WISSEN_ZIELBEREICHE';

export interface MoveReport {
  from: string;
  to: string;
  folder: string | null;
  incomingLeft: { id: string; title: string }[];
  /** Referring notes that this notebook does not show (other folder, not visible). */
  incomingElsewhere: number;
  outgoingUnresolved: string[];
  attachmentsMoved: number | null;
}

/** The allowed target scopes from the app variable (pure): trimmed, without duplicates and empty ones. */
export function parseTargets(raw: unknown, own: string | null): string[] {
  const names = String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '' && s !== own);
  return [...new Set(names)];
}

export async function notebookMoveTargets(call: NotebookCall): Promise<string[]> {
  if (call.anker) return [];
  const z = await zugang(call.appId, call.context);
  if (!z) return [];
  const app = (call.context.app ?? {}) as Record<string, unknown>;
  return parseTargets(app[WISSEN_ZIELBEREICHE_VAR], z.collection);
}

export async function moveNotebookNote(
  call: NotebookCall,
  noteId: string,
  input: { collection: string; folder?: string; version?: number; preview?: boolean }
): Promise<MoveReport> {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'A notebook of a record cannot move pages elsewhere');
  }
  const ziele = await notebookMoveTargets(call);
  if (!ziele.includes(input.collection)) {
    throw new AppError(403, 'FORBIDDEN', 'This app does not move pages to that collection');
  }
  if (input.folder !== undefined && input.folder.split('/').some((p) => p.trim() === '..')) {
    throw new AppError(400, 'BAD_REQUEST', 'A folder path cannot step outside');
  }
  await assertNoteInNotebook(call, noteId);
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(call.appId, z.connectorId, {
    method: 'POST',
    path: `/api/v1/notes/${noteId}/move-collection`,
    body: {
      collection: input.collection,
      ...(input.folder !== undefined ? { folder: normalizeFolder(input.folder) ?? '' } : {}),
      ...(input.version !== undefined ? { version: input.version } : {}),
      ...(input.preview ? { preview: true } : {}),
    },
    headers: endUserHeaders(),
  });
  if (res.status !== 200) {
    throw coreFehler(res.status, res.data, 'Die Seite konnte nicht verschoben werden');
  }
  const d = (res.data ?? {}) as Record<string, unknown>;
  const incoming = (Array.isArray(d['incoming_left']) ? d['incoming_left'] : []).map(
    (n: Record<string, unknown>) => ({ id: String(n['id'] ?? ''), title: String(n['title'] ?? '') })
  );
  // In a notebook with a scope: name only what it shows itself.
  const sichtbar =
    call.scope === null ? null : new Set((await listNotebook(call)).map((n) => n.id));
  const genannt = sichtbar ? incoming.filter((n) => sichtbar.has(n.id)) : incoming;
  const hidden = typeof d['incoming_hidden'] === 'number' ? d['incoming_hidden'] : 0;
  return {
    from: String(d['from'] ?? ''),
    to: String(d['to'] ?? ''),
    folder: typeof d['folder'] === 'string' ? d['folder'] : null,
    incomingLeft: genannt,
    incomingElsewhere: hidden + (incoming.length - genannt.length),
    outgoingUnresolved: Array.isArray(d['outgoing_unresolved'])
      ? d['outgoing_unresolved'].filter((t): t is string => typeof t === 'string')
      : [],
    attachmentsMoved: typeof d['attachments_moved'] === 'number' ? d['attachments_moved'] : null,
  };
}
