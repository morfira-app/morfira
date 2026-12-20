import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { postHttpConnectorBytes, requestHttpConnectorJson } from '../http-connectors/service.js';
import { coreFehler, zugang } from './context.js';
import {
  folderInScope,
  inScope,
  normalizeFolder,
  relativeFolder,
  type NotebookCall,
  type Sichtbarkeit,
} from './notebook.js';

/**
 * Import of a vault in the notebook (Apps ADR 0503, Core ADR-077).
 *
 * A **facade** like the notebook itself: the run lives in Core (upload in pieces,
 * prepare and import in the background, undo), the identity of the human travels along, and
 * Core creates the notes under it. Only the **scope** of the element is added here: the
 * target folder always lies within it, and a run whose target lies outside does not exist for this element
 * — otherwise a notebook “Kunden” could undo an import into “Personal”.
 *
 * A notebook at the place of work (record anchor, ADR 0384) does not import: a whole vault hangs
 * on no single record.
 */

/** Largest piece — the same limit as Core's `PART_MAX_BYTES`, below nginx's 12 MB for `/api/`. */
export const IMPORT_PART_MAX_BYTES = 8 * 1024 * 1024;

const IMPORT_ID = /^[0-9a-f-]{36}$/i;

export type ImportStatus =
  | 'uploading'
  | 'preparing'
  | 'ready'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'undone'
  | 'discarded';

const STATUS: ReadonlySet<string> = new Set<ImportStatus>([
  'uploading',
  'preparing',
  'ready',
  'running',
  'done',
  'failed',
  'cancelled',
  'interrupted',
  'undone',
  'discarded',
]);

export type ImportProfile = 'auto' | 'obsidian' | 'notion' | 'logseq' | 'joplin' | 'evernote';

const PROFILE: ReadonlySet<string> = new Set<ImportProfile>([
  'auto',
  'obsidian',
  'notion',
  'logseq',
  'joplin',
  'evernote',
]);

function profil(raw: unknown, fallback: ImportProfile): ImportProfile {
  return typeof raw === 'string' && PROFILE.has(raw) ? (raw as ImportProfile) : fallback;
}

export interface ImportPreview {
  /** The applied profile (Core ADR-082) — for “auto” the detected one. */
  profile: ImportProfile;
  /** What the profile renamed, rewrote or left out. */
  profileNotices: string[];
  notes: number;
  attachments: number;
  folders: number;
  counts: {
    renamed: number;
    retitled: number;
    skipped: number;
    notImported: number;
    notices: number;
  };
  renamed: string[];
  retitled: string[];
  skipped: string[];
  notImported: string[];
  notices: string[];
  sample: { file: string; title: string }[];
}

export interface ImportReport {
  profile: ImportProfile;
  imported: number;
  attachments: number;
  failed: string[];
  renamed: string[];
  skipped: string[];
  notImported: string[];
  notices: string[];
  undo: { trashed: number; kept: string[] } | null;
}

export interface NotebookImport {
  id: string;
  name: string;
  /** Target folder relative to the scope of the element; `null` = top level. */
  folder: string | null;
  visibility: Sichtbarkeit;
  /** The chosen profile; `auto` = Core detects it. */
  profile: ImportProfile;
  status: ImportStatus;
  parts: number;
  bytesReceived: number;
  total: number;
  done: number;
  preview: ImportPreview | null;
  report: ImportReport | null;
  error: string | null;
  createdAt: string | null;
  finishedAt: string | null;
  undoneAt: string | null;
  partMaxBytes: number;
  maxBytes: number;
}

function texte(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
}

function zahl(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

function obj(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function vorschau(raw: unknown): ImportPreview | null {
  const p = obj(raw);
  if (!p) return null;
  const c = obj(p['counts']) ?? {};
  return {
    profile: profil(p['profile'], 'obsidian'),
    profileNotices: texte(p['profile_notices']),
    notes: zahl(p['notes']),
    attachments: zahl(p['attachments']),
    folders: zahl(p['folders']),
    counts: {
      renamed: zahl(c['renamed']),
      retitled: zahl(c['retitled']),
      skipped: zahl(c['skipped']),
      notImported: zahl(c['not_imported']),
      notices: zahl(c['notices']),
    },
    renamed: texte(p['renamed']),
    retitled: texte(p['retitled']),
    skipped: texte(p['skipped']),
    notImported: texte(p['not_imported']),
    notices: texte(p['notices']),
    sample: Array.isArray(p['sample'])
      ? p['sample'].flatMap((s) => {
          const e = obj(s);
          return e ? [{ file: String(e['file'] ?? ''), title: String(e['title'] ?? '') }] : [];
        })
      : [],
  };
}

function bericht(raw: unknown): ImportReport | null {
  const r = obj(raw);
  if (!r) return null;
  const u = obj(r['undo']);
  return {
    profile: profil(r['profile'], 'obsidian'),
    imported: zahl(r['imported']),
    attachments: zahl(r['attachments']),
    failed: texte(r['failed']),
    renamed: texte(r['renamed']),
    skipped: texte(r['skipped']),
    notImported: texte(r['not_imported']),
    notices: texte(r['notices']),
    undo: u ? { trashed: zahl(u['trashed']), kept: texte(u['kept']) } : null,
  };
}

function text(raw: unknown): string | null {
  return typeof raw === 'string' ? raw : null;
}

/** A run from Core's response, with the target folder relative to the scope (pure). */
export function importAus(row: Record<string, unknown>, scope: string | null): NotebookImport {
  const status = String(row['status'] ?? '');
  return {
    id: String(row['id'] ?? ''),
    name: String(row['name'] ?? ''),
    folder: relativeFolder(normalizeFolder(row['folder']), scope),
    visibility: row['visibility'] === 'private' ? 'private' : 'shared',
    profile: profil(row['profile'], 'auto'),
    status: (STATUS.has(status) ? status : 'failed') as ImportStatus,
    parts: zahl(row['parts']),
    bytesReceived: zahl(row['bytes_received']),
    total: zahl(row['total']),
    done: zahl(row['done']),
    preview: vorschau(row['preview']),
    report: bericht(row['report']),
    error: text(row['error']),
    createdAt: text(row['created_at']),
    finishedAt: text(row['finished_at']),
    undoneAt: text(row['undone_at']),
    partMaxBytes: zahl(row['part_max_bytes']) || IMPORT_PART_MAX_BYTES,
    maxBytes: zahl(row['max_bytes']),
  };
}

/** The default target folder (pure): `Import/<Name>`, a slash in the name does not separate. */
export function defaultImportFolder(name: string): string {
  const clean = name.replace(/[\\/]+/g, '_').trim() || 'Vault';
  return `Import/${clean}`;
}

function nurOhneAnker(call: NotebookCall): void {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'A notebook of a record cannot import a vault');
  }
}

async function verbindung(
  call: NotebookCall
): Promise<{ connectorId: number; collection: string }> {
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  return z;
}

async function core(
  call: NotebookCall,
  init: { method?: 'GET' | 'POST'; path: string; body?: unknown },
  fallback: string,
  ok: readonly number[] = [200]
): Promise<Record<string, unknown> | Record<string, unknown>[]> {
  const z = await verbindung(call);
  const res = await requestHttpConnectorJson(call.appId, z.connectorId, {
    method: init.method ?? 'GET',
    path: init.path.replace('{collection}', encodeURIComponent(z.collection)),
    ...(init.body !== undefined ? { body: init.body } : {}),
    headers: endUserHeaders(),
  });
  if (!ok.includes(res.status)) throw coreFehler(res.status, res.data, fallback);
  return (res.data ?? {}) as Record<string, unknown>;
}

function pruefeId(importId: string): void {
  if (!IMPORT_ID.test(importId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid import id');
}

/** A run of this element — one whose target lies outside the scope does not exist here. */
function imBereich(row: Record<string, unknown>, call: NotebookCall): NotebookImport {
  if (!inScope(normalizeFolder(row['folder']), call.scope)) {
    throw new AppError(404, 'NOT_FOUND', 'Import not found');
  }
  return importAus(row, call.scope);
}

export async function listNotebookImports(call: NotebookCall): Promise<NotebookImport[]> {
  nurOhneAnker(call);
  const rows = await core(
    call,
    { path: '/api/v1/notes/imports?collection={collection}' },
    'Importe konnten nicht geladen werden'
  );
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => inScope(normalizeFolder(row['folder']), call.scope))
    .map((row) => importAus(row, call.scope));
}

export async function createNotebookImport(
  call: NotebookCall,
  input: { name: string; folder?: string; visibility?: Sichtbarkeit; profile?: ImportProfile }
): Promise<NotebookImport> {
  nurOhneAnker(call);
  const z = await verbindung(call);
  const ziel = folderInScope(input.folder ?? defaultImportFolder(input.name), call.scope);
  const row = await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/imports',
      body: {
        collection: z.collection,
        name: input.name.trim(),
        folder: ziel ?? '',
        visibility: input.visibility ?? 'shared',
        profile: input.profile ?? 'auto',
      },
    },
    'Import konnte nicht angelegt werden',
    [201]
  );
  return imBereich(row as Record<string, unknown>, call);
}

export async function readNotebookImport(
  call: NotebookCall,
  importId: string
): Promise<NotebookImport> {
  nurOhneAnker(call);
  pruefeId(importId);
  const row = await core(
    call,
    { path: `/api/v1/notes/imports/${importId}` },
    'Import konnte nicht geladen werden'
  );
  return imBereich(row as Record<string, unknown>, call);
}

/** Pass a piece of the ZIP to Core. First the run (scope!), then the bytes. */
export async function uploadNotebookImportPart(
  call: NotebookCall,
  importId: string,
  index: number,
  bytes: Uint8Array
): Promise<NotebookImport> {
  await readNotebookImport(call, importId);
  if (bytes.length === 0) throw new AppError(400, 'EMPTY_UPLOAD', 'Empty upload body');
  if (bytes.length > IMPORT_PART_MAX_BYTES) {
    throw new AppError(413, 'TOO_LARGE', 'A part exceeds 8 MB');
  }
  const z = await verbindung(call);
  const row = await postHttpConnectorBytes(
    call.appId,
    z.connectorId,
    `/api/v1/notes/imports/${importId}/parts`,
    { index: String(index) },
    bytes,
    'application/octet-stream',
    endUserHeaders()
  );
  return imBereich((row ?? {}) as Record<string, unknown>, call);
}

export type ImportSchritt = 'prepare' | 'start' | 'cancel' | 'undo';

/** Prepare, start, cancel, undo — each after the check of the scope. */
export async function stepNotebookImport(
  call: NotebookCall,
  importId: string,
  schritt: ImportSchritt
): Promise<NotebookImport> {
  await readNotebookImport(call, importId);
  const row = await core(
    call,
    { method: 'POST', path: `/api/v1/notes/imports/${importId}/${schritt}` },
    'Import konnte nicht fortgesetzt werden'
  );
  return imBereich(row as Record<string, unknown>, call);
}
