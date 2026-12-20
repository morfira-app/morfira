import type { ContextTree } from '@morfira/types';
import {
  isNotebookIcon,
  NOTEBOOK_SECTION_COLORS,
  type NotebookSectionColor,
} from '@morfira/zod-schemas';
import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import {
  ANCHOR_PROPERTY,
  anchorFrontmatter,
  anchorsFor,
  fieldAnchor,
  levelOf,
  recordAnchor,
  tableAnchor,
  type AnchorTarget,
} from './anchors.js';
import { coreFehler, zugang } from './context.js';

/**
 * The notebook (ADR 0380): sections, pages and a page
 * in **one** element instead of 26 wired-up building blocks.
 *
 * Like “Knowledge at the place of work” (ADR 0349) a **facade** over Core's note API: the same connector
 * and scope (`WISSEN_CONNECTOR`, `WISSEN_COLLECTION`), the identity of the human travels along
 * (ADR 0156), and what they may see and change is decided by Core. Only the **scope**
 * of the element is added here: if `scope: "Kunden"` is on the element, the facade delivers only notes in
 * “Kunden” and below and creates only there — otherwise the boundary would be drawn only in the UI
 * (the mask is the permission, ADR 0166).
 */

export type Sichtbarkeit = 'shared' | 'private';

export interface NotebookEntry {
  id: string;
  title: string;
  folder: string | null;
  visibility: Sichtbarkeit;
  owner: string | null;
  updatedAt: string | null;
  /** Position in the section (Core ADR-067); `null` = after the ordered ones, by title. */
  position: number | null;
  /** Indentation as a subpage, 0–2. */
  indent: number;
  /** Further names from `aliases:` under which a `[[link]]` hits the page (Core ADR-076). */
  aliases: string[];
  /** Icon of the page from the property `icon:` (ADR 0529) — only if it is one. */
  icon: string | null;
}

/** A created section — also one without a page (Core ADR-067), with color and icon (ADR 0529). */
export interface NotebookFolder {
  path: string;
  position: number | null;
  color: NotebookSectionColor | null;
  icon: string | null;
}

const FARBEN: ReadonlySet<string> = new Set(NOTEBOOK_SECTION_COLORS);
/** A color that this UI knows — an unknown key (newer instance) is dropped. */
const farbe = (v: unknown): NotebookSectionColor | null =>
  typeof v === 'string' && FARBEN.has(v) ? (v as NotebookSectionColor) : null;

export interface NotebookNote extends NotebookEntry {
  bodyMd: string;
  version: number | null;
  /** Text a model wrote went into this page — writing aid or an accepted AI proposal (ADR 0619). */
  aiAssisted: boolean;
  backlinks: { id: string; title: string }[];
  openProposals: number;
  /** Open conversations on text passages (Core ADR-088, ADR 0521) — comments not yet resolved. */
  openComments: number;
  /** Saved, but not yet prepared for search and questions (Core ADR-046). */
  indexError: string | null;
  /** “Responsible: anna · review due …” (Core ADR-061) — `null` without a statement. */
  stewardshipLabel: string | null;
  /** “Cited 12× in answers” (Core ADR-059) — `null` without citations. */
  citationLabel: string | null;
  /** Own properties of the note, without the default of the folder — for the form. */
  ownStewardUser: string | null;
  ownStewardGroup: string | null;
  ownReviewIntervalDays: number | null;
}

/** Rows of the sidebar — depending on the tab with their own fields, always with `id`/`title` where they exist. */
export type PanelRow = Record<string, unknown>;

export const PANELS = ['revisions', 'proposals', 'related', 'mentions'] as const;
export type Panel = (typeof PANELS)[number];

/** No notebook shows more notes at once; Core caps at 500 (`limit`). */
const MAX_NOTES = 500;
const NOTE_ID = /^[0-9a-f-]{36}$/i;

/** A folder path without leading/trailing slashes; empty → `null` (top level). */
export function normalizeFolder(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const parts = raw
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  return parts.length > 0 ? parts.join('/') : null;
}

/** Does `folder` lie in the scope `scope` (equal or below)? Without a scope: everything (pure). */
export function inScope(folder: string | null, scope: string | null): boolean {
  if (scope === null) return true;
  return folder === scope || (folder !== null && folder.startsWith(`${scope}/`));
}

/**
 * Where a page belongs that the element creates or moves (pure): a path applies **relative
 * to the scope** — in the notebook “Kunden” “Meier” thus means “Kunden/Meier”. This way an element can
 * never write out of its scope, not even with `..`, which does not exist in folder paths.
 */
export function folderInScope(relative: string | undefined, scope: string | null): string | null {
  const rel = normalizeFolder(relative ?? '');
  if (rel !== null && rel.split('/').some((p) => p === '.' || p === '..')) {
    throw new AppError(400, 'BAD_REQUEST', 'A folder path cannot step outside');
  }
  if (scope === null) return rel;
  return rel === null ? scope : `${scope}/${rel}`;
}

/** The path relative to the scope — the way the element shows it (pure). */
export function relativeFolder(folder: string | null, scope: string | null): string | null {
  if (scope === null || folder === null) return folder;
  if (folder === scope) return null;
  return folder.startsWith(`${scope}/`) ? folder.slice(scope.length + 1) : folder;
}

function entry(row: Record<string, unknown>, scope: string | null): NotebookEntry {
  const folder = typeof row['folder'] === 'string' ? row['folder'] : null;
  return {
    id: String(row['id'] ?? ''),
    title: String(row['title'] ?? ''),
    folder: relativeFolder(normalizeFolder(folder), scope),
    visibility: row['visibility'] === 'private' ? 'private' : 'shared',
    owner: typeof row['owner'] === 'string' ? row['owner'] : null,
    updatedAt: typeof row['updated_at'] === 'string' ? row['updated_at'] : null,
    position: typeof row['position'] === 'number' ? row['position'] : null,
    indent: typeof row['indent'] === 'number' ? row['indent'] : 0,
    aliases: Array.isArray(row['aliases'])
      ? row['aliases'].filter((a): a is string => typeof a === 'string')
      : [],
    icon: seitenIcon(row['properties']),
  };
}

/** The icon of a page from its properties (`icon:` in the head, ADR 0529) — otherwise `null`. */
function seitenIcon(properties: unknown): string | null {
  if (!properties || typeof properties !== 'object') return null;
  const v = (properties as Record<string, unknown>)['icon'];
  const roh = typeof v === 'string' ? v.trim() : '';
  return isNotebookIcon(roh) ? roh : null;
}

export interface NotebookCall {
  appId: number;
  context: ContextTree;
  scope: string | null;
  /** The stored configuration of the element — for switches like `aiAssist` (ADR 0507). */
  config?: Record<string, unknown>;
  /**
   * Notebook at the place of work (phase 5, ADR 0384): if a table is on the element, it shows only pages
   * that hang on this record (otherwise field, otherwise table), and creates new ones with the anchor.
   */
  anker?: AnchorTarget;
}

/**
 * Put the anchor into a text (pure): if it already has a YAML head (a template with
 * `status: offen`), `data_ref` goes into that — nobody would read two heads in a row as one.
 */
export function mitAnker(body: string, anchors: string[]): string {
  const kopf = anchorFrontmatter(anchors);
  if (!/^---[ \t]*\n/.test(body)) return kopf + body;
  const innen = kopf.slice(4, kopf.length - 4); // without its own `---` lines
  return body.replace(/^---[ \t]*\n/, `---\n${innen}`);
}

/** The most precise anchor of a target — the pages of this notebook hang on it (pure). */
export function genauesterAnker(t: AnchorTarget): string {
  if (t.recordKey) return recordAnchor(t, t.recordKey);
  if (t.field) return fieldAnchor(t, t.field);
  return tableAnchor(t);
}

function nurOhneAnker(call: NotebookCall): void {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'Sections are not available in a notebook of a record');
  }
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
    path: init.path.replace('{collection}', encodeURIComponent(z.collection)),
    ...(init.body !== undefined ? { body: init.body } : {}),
    headers: endUserHeaders(),
  });
  if (!ok.includes(res.status)) throw coreFehler(res.status, res.data, fallback);
  return res.data;
}

async function collectionOf(call: NotebookCall): Promise<string> {
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  return z.collection;
}

function pruefeId(noteId: string): void {
  if (!NOTE_ID.test(noteId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid note id');
}

/** `false` if the app has set up no knowledge — the element says so instead of staying empty. */
export async function notebookConfigured(call: NotebookCall): Promise<boolean> {
  return (await zugang(call.appId, call.context)) !== null;
}

/**
 * All pages in the scope, by title. `visibility` narrows what Core shows anyway; `tag` to the
 * pages with this tag (tag view, ADR 0504).
 */
export async function listNotebook(
  call: NotebookCall,
  visibility?: Sichtbarkeit,
  tag?: string
): Promise<NotebookEntry[]> {
  const data = await core(
    call,
    {
      path:
        `/api/v1/notes?collection={collection}&limit=${MAX_NOTES}` +
        (visibility ? `&visibility=${visibility}` : '') +
        (tag ? `&tag=${encodeURIComponent(tag)}` : '') +
        (call.anker
          ? `&property=${encodeURIComponent(`${ANCHOR_PROPERTY}=${genauesterAnker(call.anker)}`)}`
          : ''),
    },
    'Notizen konnten nicht geladen werden'
  );
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  return rows
    .filter((r) => inScope(normalizeFolder(r['folder']), call.scope))
    .map((r) => entry(r, call.scope));
}

/** Raw note from Core, only if it lies in the scope — otherwise 404 like an invisible one. */
async function rohNotiz(call: NotebookCall, noteId: string): Promise<Record<string, unknown>> {
  pruefeId(noteId);
  const row = ((await core(
    call,
    { path: `/api/v1/notes/${noteId}` },
    'Notiz konnte nicht geladen werden'
  )) ?? {}) as Record<string, unknown>;
  if (row['deleted'] === true || !inScope(normalizeFolder(row['folder']), call.scope)) {
    throw new AppError(404, 'NOT_FOUND', 'Note not found');
  }
  // At the place of work only what hangs on this record, a field or the table belongs here —
  // a note about another record does not (like `knowledge-context`, ADR 0349).
  if (call.anker && !levelOf(row['properties'], call.anker)) {
    throw new AppError(404, 'NOT_FOUND', 'Note not found');
  }
  return row;
}

/**
 * Does this page belong to this notebook? Throws 404 like for an invisible one — the check
 * for calls that only name a page (merge, extract; ADR 0505).
 */
export async function assertNoteInNotebook(call: NotebookCall, noteId: string): Promise<void> {
  await rohNotiz(call, noteId);
}

/** Ids of the pages in the scope — only needed if the element has a scope. */
async function idsImBereich(call: NotebookCall): Promise<Set<string> | null> {
  if (call.scope === null && !call.anker) return null;
  return new Set((await listNotebook(call)).map((n) => n.id));
}

export async function readNotebookNote(call: NotebookCall, noteId: string): Promise<NotebookNote> {
  const row = await rohNotiz(call, noteId);
  const erlaubt = await idsImBereich(call);
  const backlinks = (Array.isArray(row['backlinks']) ? row['backlinks'] : [])
    .map((b) => b as Record<string, unknown>)
    .map((b) => ({ id: String(b['id'] ?? ''), title: String(b['title'] ?? '') }))
    .filter((b) => b.id && (erlaubt === null || erlaubt.has(b.id)));
  return {
    ...entry(row, call.scope),
    bodyMd: String(row['body_md'] ?? ''),
    version: typeof row['version'] === 'number' ? row['version'] : null,
    aiAssisted: row['ai_assisted'] === true,
    backlinks,
    openProposals: typeof row['open_proposals'] === 'number' ? row['open_proposals'] : 0,
    openComments: typeof row['open_comments'] === 'number' ? row['open_comments'] : 0,
    indexError: typeof row['index_error'] === 'string' ? row['index_error'] : null,
    stewardshipLabel:
      typeof row['stewardship_label'] === 'string' ? row['stewardship_label'] : null,
    citationLabel: typeof row['citation_label'] === 'string' ? row['citation_label'] : null,
    ownStewardUser: typeof row['own_steward_user'] === 'string' ? row['own_steward_user'] : null,
    ownStewardGroup: typeof row['own_steward_group'] === 'string' ? row['own_steward_group'] : null,
    ownReviewIntervalDays:
      typeof row['own_review_interval_days'] === 'number' ? row['own_review_interval_days'] : null,
  };
}

export async function createNotebookNote(
  call: NotebookCall,
  input: { title: string; folder?: string; visibility?: Sichtbarkeit }
): Promise<NotebookEntry> {
  const data = await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes',
      body: {
        collection: await collectionOf(call),
        title: input.title.trim(),
        // At the place of work the new page carries its anchors in the YAML head (Core ADR-063).
        body_md: call.anker ? anchorFrontmatter(anchorsFor(call.anker)) : '',
        visibility: input.visibility ?? 'shared',
        folder: folderInScope(input.folder, call.scope) ?? '',
      },
    },
    'Notiz konnte nicht angelegt werden',
    [200, 201]
  );
  return entry((data ?? {}) as Record<string, unknown>, call.scope);
}

export interface NotebookSaved {
  version: number | null;
  indexError: string | null;
  title: string;
  folder: string | null;
  visibility: Sichtbarkeit;
  aiAssisted: boolean;
}

export async function updateNotebookNote(
  call: NotebookCall,
  noteId: string,
  input: {
    bodyMd?: string;
    baseVersion?: number;
    title?: string;
    folder?: string;
    visibility?: Sichtbarkeit;
    /** Text from the writing aid went in (ADR 0619) — Core keeps the mark, it cannot be taken back. */
    aiAssisted?: boolean;
  }
): Promise<NotebookSaved> {
  await rohNotiz(call, noteId);
  const data = (await core(
    call,
    {
      method: 'PUT',
      path: `/api/v1/notes/${noteId}`,
      body: {
        ...(input.bodyMd !== undefined ? { body_md: input.bodyMd } : {}),
        ...(input.baseVersion !== undefined ? { base_version: input.baseVersion } : {}),
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        // Core: "" = top level of the collection. In a scope, empty means “top level of the scope”.
        ...(input.folder !== undefined
          ? { folder: folderInScope(input.folder, call.scope) ?? '' }
          : {}),
        ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
        ...(input.aiAssisted ? { ai_assisted: true } : {}),
      },
    },
    'Notiz konnte nicht gespeichert werden'
  )) as Record<string, unknown> | null;
  const row = data ?? {};
  return {
    version: typeof row['version'] === 'number' ? row['version'] : null,
    indexError: typeof row['index_error'] === 'string' ? row['index_error'] : null,
    title: String(row['title'] ?? input.title ?? ''),
    folder: relativeFolder(normalizeFolder(row['folder']), call.scope),
    visibility: row['visibility'] === 'private' ? 'private' : 'shared',
    aiAssisted: row['ai_assisted'] === true,
  };
}

export async function deleteNotebookNote(call: NotebookCall, noteId: string): Promise<void> {
  await rohNotiz(call, noteId);
  await core(
    call,
    { method: 'DELETE', path: `/api/v1/notes/${noteId}` },
    'Notiz konnte nicht gelöscht werden',
    [200, 204]
  );
}

/** A tab of the sidebar — loaded only when it is open. */
export async function notebookPanel(
  call: NotebookCall,
  noteId: string,
  panel: Panel
): Promise<PanelRow[]> {
  await rohNotiz(call, noteId);
  const pfad: Record<Panel, string> = {
    revisions: `/api/v1/notes/${noteId}/revisions`,
    proposals: `/api/v1/notes/proposals?collection={collection}&document_id=${noteId}`,
    related: `/api/v1/notes/${noteId}/link-suggestions`,
    mentions: `/api/v1/notes/${noteId}/unlinked-mentions`,
  };
  const data = await core(call, { path: pfad[panel] }, 'Konnte nicht geladen werden');
  const rows = Array.isArray(data) ? (data as PanelRow[]) : [];
  // Related and mentioned notes are other pages — only what lies in the scope is shown.
  if (panel !== 'related' && panel !== 'mentions') return rows;
  const erlaubt = await idsImBereich(call);
  return erlaubt === null ? rows : rows.filter((r) => erlaubt.has(String(r['id'] ?? '')));
}

// ── Network (ADR 0530; Core ADR-092) ────────────────────────────────────────────────────────────

/** Deeper than two steps the surroundings of a page become half the holdings (as in Core). */
export const MAX_GRAPH_DEPTH = 2;
/** Prefix of an open link — Core assigns it, a note identifier is a UUID. */
export const MISSING_PREFIX = 'missing:';

export interface NotebookGraphNode {
  id: string;
  title: string;
  /** Section relative to the scope — the UI colors the node with its color. */
  folder: string | null;
  /** An open link: the page does not exist yet, the title is in the text. */
  missing: boolean;
}

export interface NotebookGraph {
  center: string;
  nodes: NotebookGraphNode[];
  edges: { from: string; to: string }[];
}

/**
 * The surroundings of a page, trimmed to the scope of the notebook (pure).
 *
 * A page outside drops out — and with it what was reachable only through it: a node of the
 * second level whose path to the center leads through another scope would otherwise stand there without a line.
 * So the neighborhood is computed **anew** after trimming. Open links are leaves.
 */
export function graphImBereich(
  roh: unknown,
  center: string,
  depth: number,
  scope: string | null,
  erlaubt: Set<string> | null
): NotebookGraph {
  const daten = (roh ?? {}) as Record<string, unknown>;
  const rohKnoten = Array.isArray(daten['nodes']) ? (daten['nodes'] as unknown[]) : [];
  const rohKanten = Array.isArray(daten['edges']) ? (daten['edges'] as unknown[]) : [];
  const knoten = new Map<string, NotebookGraphNode>();
  for (const k of rohKnoten) {
    const r = (k ?? {}) as Record<string, unknown>;
    const id = String(r['id'] ?? '');
    if (!id) continue;
    const missing = r['missing'] === true || id.startsWith(MISSING_PREFIX);
    const folder = normalizeFolder(r['folder']);
    if (!missing && id !== center) {
      if (!inScope(folder, scope)) continue;
      if (erlaubt !== null && !erlaubt.has(id)) continue;
    }
    knoten.set(id, {
      id,
      title: String(r['title'] ?? ''),
      folder: missing ? null : relativeFolder(folder, scope),
      missing,
    });
  }
  const kanten: { from: string; to: string }[] = [];
  const nachbarn = new Map<string, Set<string>>();
  for (const k of rohKanten) {
    const r = (k ?? {}) as Record<string, unknown>;
    const from = String(r['from'] ?? '');
    const to = String(r['to'] ?? '');
    if (from === to || !knoten.has(from) || !knoten.has(to)) continue;
    kanten.push({ from, to });
    for (const [a, b] of [
      [from, to],
      [to, from],
    ] as const) {
      const set = nachbarn.get(a) ?? new Set<string>();
      set.add(b);
      nachbarn.set(a, set);
    }
  }
  const gefunden = new Set([center]);
  let rand = [center];
  for (let i = 0; i < Math.max(1, Math.min(MAX_GRAPH_DEPTH, depth)); i++) {
    const weiter: string[] = [];
    for (const k of rand) {
      if (knoten.get(k)?.missing) continue;
      for (const n of nachbarn.get(k) ?? []) {
        if (!gefunden.has(n)) {
          gefunden.add(n);
          weiter.push(n);
        }
      }
    }
    rand = weiter;
  }
  return {
    center,
    nodes: [...knoten.values()].filter((n) => gefunden.has(n.id)),
    edges: kanten.filter((e) => gefunden.has(e.from) && gefunden.has(e.to)),
  };
}

/** The surroundings of the open page for the “Network” tab — with open links of the page. */
export async function notebookGraph(
  call: NotebookCall,
  noteId: string,
  depth: number
): Promise<NotebookGraph> {
  await rohNotiz(call, noteId);
  const tiefe = Math.max(1, Math.min(MAX_GRAPH_DEPTH, Math.trunc(depth) || 1));
  const data = await core(
    call,
    {
      path: `/api/v1/notes/graph?collection={collection}&center=${noteId}&depth=${tiefe}&unresolved=true`,
    },
    'Netz konnte nicht geladen werden'
  );
  return graphImBereich(data, noteId, tiefe, call.scope, await idsImBereich(call));
}

export async function restoreNotebookRevision(
  call: NotebookCall,
  noteId: string,
  version: number
): Promise<void> {
  await rohNotiz(call, noteId);
  await core(
    call,
    { method: 'POST', path: `/api/v1/notes/${noteId}/revisions/${version}/restore` },
    'Fassung konnte nicht wiederhergestellt werden'
  );
}

export async function linkNotebookNote(
  call: NotebookCall,
  noteId: string,
  input: { title: string; mode: 'mention' | 'see_also' }
): Promise<void> {
  await rohNotiz(call, noteId);
  await core(
    call,
    { method: 'POST', path: `/api/v1/notes/${noteId}/links`, body: input },
    'Verweis konnte nicht gesetzt werden',
    [200, 201]
  );
}

// ── Order (phase 3; Core ADR-067) ─────────────────────────────────────────────────────────

/** Sections in the scope, relative to it — the scope itself is the top level, not a section. */
export async function listNotebookFolders(call: NotebookCall): Promise<NotebookFolder[]> {
  // At the place of work sections arise only from the pages of the record.
  if (call.anker) return [];
  const data = await core(
    call,
    { path: '/api/v1/notes/folders?collection={collection}' },
    'Abschnitte konnten nicht geladen werden'
  );
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  const out: NotebookFolder[] = [];
  for (const r of rows) {
    const path = normalizeFolder(r['path']);
    if (path === null || !inScope(path, call.scope) || path === call.scope) continue;
    out.push({
      path: relativeFolder(path, call.scope) ?? path,
      position: typeof r['position'] === 'number' ? r['position'] : null,
      color: farbe(r['color']),
      icon: isNotebookIcon(r['icon']) ? r['icon'] : null,
    });
  }
  return out;
}

/** A section path in the scope — never empty: the top level is not a section that one creates. */
function abschnitt(relative: string, scope: string | null): string {
  const pfad = folderInScope(relative, scope);
  if (pfad === null || pfad === scope || normalizeFolder(relative) === null) {
    throw new AppError(400, 'BAD_REQUEST', 'A section needs a name');
  }
  return pfad;
}

export async function createNotebookFolder(call: NotebookCall, path: string): Promise<void> {
  nurOhneAnker(call);
  await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/folders',
      body: { collection: await collectionOf(call), path: abschnitt(path, call.scope) },
    },
    'Abschnitt konnte nicht angelegt werden',
    [200, 201]
  );
}

export async function deleteNotebookFolder(call: NotebookCall, path: string): Promise<void> {
  nurOhneAnker(call);
  const pfad = abschnitt(path, call.scope);
  await core(
    call,
    {
      method: 'DELETE',
      path: `/api/v1/notes/folders?collection={collection}&path=${encodeURIComponent(pfad)}`,
    },
    'Abschnitt konnte nicht entfernt werden',
    [200, 204]
  );
}

export async function renameNotebookFolder(
  call: NotebookCall,
  from: string,
  to: string
): Promise<{ path: string; notes: number }> {
  nurOhneAnker(call);
  const data = (await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/folders/rename',
      body: {
        collection: await collectionOf(call),
        old: abschnitt(from, call.scope),
        new: abschnitt(to, call.scope),
      },
    },
    'Abschnitt konnte nicht umbenannt werden'
  )) as Record<string, unknown> | null;
  return {
    path: relativeFolder(normalizeFolder(data?.['path']), call.scope) ?? to,
    notes: typeof data?.['notes'] === 'number' ? data['notes'] : 0,
  };
}

export async function orderNotebookFolders(call: NotebookCall, paths: string[]): Promise<void> {
  nurOhneAnker(call);
  await core(
    call,
    {
      method: 'PUT',
      path: '/api/v1/notes/folders/order',
      body: {
        collection: await collectionOf(call),
        paths: paths.map((p) => abschnitt(p, call.scope)),
      },
    },
    'Reihenfolge konnte nicht gespeichert werden'
  );
}

/** Color and icon of a section (ADR 0529, Core ADR-091) — `null` deletes. */
export async function styleNotebookFolder(
  call: NotebookCall,
  path: string,
  style: { color: NotebookSectionColor | null; icon: string | null }
): Promise<void> {
  nurOhneAnker(call);
  await core(
    call,
    {
      method: 'PUT',
      path: '/api/v1/notes/folders/style',
      body: {
        collection: await collectionOf(call),
        path: abschnitt(path, call.scope),
        color: style.color,
        icon: style.icon,
      },
    },
    'Farbe und Icon konnten nicht gespeichert werden'
  );
}

/** Order and indentation of the pages of a section (relative; empty = top level of the scope). */
export async function orderNotebookNotes(
  call: NotebookCall,
  folder: string | undefined,
  items: { id: string; indent?: number | undefined }[]
): Promise<void> {
  for (const i of items) pruefeId(i.id);
  await core(
    call,
    {
      method: 'PUT',
      path: '/api/v1/notes/order',
      body: {
        collection: await collectionOf(call),
        folder: folderInScope(folder, call.scope) ?? '',
        items,
      },
    },
    'Reihenfolge konnte nicht gespeichert werden'
  );
}

/**
 * Move a page together with its subpages into a section and arrange it there — one Core call,
 * one transaction (ADR 0524, Core ADR-089). Target relative to the scope; Core checks with `scope` that
 * target and pages lie within it, and with the permissions of the human that they may change every page.
 */
export async function moveNotebookBlock(
  call: NotebookCall,
  folder: string,
  ids: string[],
  items: { id: string; indent?: number | undefined }[]
): Promise<{ moved: number; versions: Record<string, number> }> {
  for (const id of ids) pruefeId(id);
  for (const i of items) pruefeId(i.id);
  const data = (await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/move-block',
      body: {
        collection: await collectionOf(call),
        folder: folderInScope(folder, call.scope) ?? '',
        ids,
        items,
        scope: call.scope ?? null,
      },
    },
    'Seiten konnten nicht verschoben werden'
  )) as Record<string, unknown> | null;
  const versions: Record<string, number> = {};
  const roh = data?.['versions'];
  if (roh && typeof roh === 'object') {
    for (const [id, v] of Object.entries(roh as Record<string, unknown>))
      if (typeof v === 'number') versions[id] = v;
  }
  return { moved: typeof data?.['moved'] === 'number' ? data['moved'] : 0, versions };
}

// ── Comfort (phase 4; Core ADR-068) ─────────────────────────────────────────────────────────

export interface NotebookHit {
  id: string;
  title: string;
  folder: string | null;
  snippet: string;
}

/** Search in the notebook — Core's full-text/trigram/vector search, narrowed to the scope. */
export async function searchNotebook(call: NotebookCall, q: string): Promise<NotebookHit[]> {
  const frage = q.trim();
  if (!frage) return [];
  const data = await core(
    call,
    {
      path: `/api/v1/notes/search?collection={collection}&limit=50&q=${encodeURIComponent(frage.slice(0, 500))}`,
    },
    'Suche fehlgeschlagen'
  );
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  const erlaubt = call.anker ? await idsImBereich(call) : null;
  return rows
    .filter((r) => inScope(normalizeFolder(r['folder']), call.scope))
    .filter((r) => erlaubt === null || erlaubt.has(String(r['id'] ?? '')))
    .map((r) => ({
      id: String(r['id'] ?? r['document_id'] ?? ''),
      title: String(r['title'] ?? ''),
      folder: relativeFolder(normalizeFolder(r['folder']), call.scope),
      snippet: typeof r['snippet'] === 'string' ? r['snippet'] : '',
    }))
    .filter((r) => r.id);
}

export interface NotebookTask {
  id: string;
  title: string;
  folder: string | null;
  line: number;
  text: string;
}

/** Open tasks (`- [ ]`) of all pages in the scope (Core ADR-068). */
export async function notebookTasks(call: NotebookCall): Promise<NotebookTask[]> {
  const ordner = call.scope ? `&folder=${encodeURIComponent(call.scope)}` : '';
  const data = await core(
    call,
    { path: `/api/v1/notes/tasks?collection={collection}${ordner}` },
    'Aufgaben konnten nicht geladen werden'
  );
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  const erlaubt = call.anker ? await idsImBereich(call) : null;
  return rows
    .filter((r) => inScope(normalizeFolder(r['folder']), call.scope))
    .filter((r) => erlaubt === null || erlaubt.has(String(r['id'] ?? '')))
    .map((r) => ({
      id: String(r['id'] ?? ''),
      title: String(r['title'] ?? ''),
      folder: relativeFolder(normalizeFolder(r['folder']), call.scope),
      line: typeof r['line'] === 'number' ? r['line'] : -1,
      text: String(r['text'] ?? ''),
    }));
}

/** Check off a task — only if the line still reads the same (otherwise Core reports 409). */
export async function toggleNotebookTask(
  call: NotebookCall,
  noteId: string,
  input: { line: number; text: string; done: boolean }
): Promise<{ version: number | null }> {
  await rohNotiz(call, noteId);
  const data = (await core(
    call,
    { method: 'POST', path: `/api/v1/notes/${noteId}/tasks/toggle`, body: input },
    'Aufgabe konnte nicht geändert werden'
  )) as Record<string, unknown> | null;
  return { version: typeof data?.['version'] === 'number' ? data['version'] : null };
}

/** The templates of the collection — titles suffice; they apply throughout Knowledge, also in a scope. */
export async function notebookTemplates(call: NotebookCall): Promise<{ title: string }[]> {
  const data = await core(
    call,
    { path: '/api/v1/notes/templates?collection={collection}' },
    'Vorlagen konnten nicht geladen werden'
  );
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  return rows.map((r) => ({ title: String(r['title'] ?? '') })).filter((r) => r.title);
}

/** A page from a template, in the scope (placeholders like `{{date}}` are resolved by Core). */
export async function createNotebookFromTemplate(
  call: NotebookCall,
  input: { template: string; title: string; folder?: string; visibility?: Sichtbarkeit }
): Promise<NotebookEntry> {
  const data = await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/from-template',
      body: {
        collection: await collectionOf(call),
        template: input.template,
        title: input.title.trim(),
        folder: folderInScope(input.folder, call.scope) ?? '',
        visibility: input.visibility ?? 'shared',
      },
    },
    'Seite konnte nicht aus der Vorlage angelegt werden',
    [200, 201]
  );
  const row = (data ?? {}) as Record<string, unknown>;
  if (call.anker && typeof row['id'] === 'string') {
    // The template does not know the record — the anchor goes before its text, otherwise the new
    // page would not be in this notebook.
    await core(
      call,
      {
        method: 'PUT',
        path: `/api/v1/notes/${row['id']}`,
        body: {
          body_md: mitAnker(String(row['body_md'] ?? ''), anchorsFor(call.anker)),
        },
      },
      'Anker konnte nicht gesetzt werden'
    );
  }
  return entry(row, call.scope);
}

/**
 * The note of the day (Core K10). Only without a scope: Core creates it in its daily-note folder —
 * a notebook “Kunden” would otherwise create a page outside itself.
 */
export async function notebookDaily(call: NotebookCall): Promise<NotebookEntry> {
  if (call.scope !== null || call.anker) {
    throw new AppError(409, 'CONFLICT', 'The daily note lives outside this notebook');
  }
  const data = await core(
    call,
    { method: 'POST', path: '/api/v1/notes/daily', body: { collection: await collectionOf(call) } },
    'Notiz des Tages konnte nicht geöffnet werden',
    [200, 201]
  );
  return entry((data ?? {}) as Record<string, unknown>, call.scope);
}

// ── Parity with the old Notes page (phase 6, ADR 0385) ─────────────────────────────

/** An earlier version together with the current text — what the comparison puts side by side. */
export async function notebookRevision(
  call: NotebookCall,
  noteId: string,
  version: number
): Promise<{ version: number; bodyMd: string; currentBodyMd: string }> {
  await rohNotiz(call, noteId);
  const row = ((await core(
    call,
    { path: `/api/v1/notes/${noteId}/revisions/${version}` },
    'Fassung konnte nicht geladen werden'
  )) ?? {}) as Record<string, unknown>;
  return {
    version,
    bodyMd: String(row['body_md'] ?? ''),
    currentBodyMd: String(row['current_body_md'] ?? ''),
  };
}

/** Set responsibility and review deadline (Core ADR-061) — empty means: default of the folder. */
export async function setNotebookStewardship(
  call: NotebookCall,
  noteId: string,
  input: { stewardUser?: string; stewardGroup?: string; reviewIntervalDays?: number | null }
): Promise<void> {
  await rohNotiz(call, noteId);
  await core(
    call,
    {
      method: 'PUT',
      path: `/api/v1/notes/${noteId}/stewardship`,
      body: {
        steward_user: input.stewardUser ?? null,
        steward_group: input.stewardGroup ?? null,
        review_interval_days: input.reviewIntervalDays ?? null,
      },
    },
    'Zuständigkeit konnte nicht gespeichert werden'
  );
}

/** “I'll take care of it” — the own person as responsible. */
export async function claimNotebookStewardship(call: NotebookCall, noteId: string): Promise<void> {
  await rohNotiz(call, noteId);
  await core(
    call,
    { method: 'POST', path: `/api/v1/notes/${noteId}/stewardship/claim` },
    'Zuständigkeit konnte nicht übernommen werden'
  );
}

/** Submit a change proposal (Core ADR-057) — “Complete” of the AI help. */
export async function proposeNotebookChange(
  call: NotebookCall,
  noteId: string,
  input: { bodyMd: string; reason: string; baseVersion?: number | undefined }
): Promise<void> {
  await rohNotiz(call, noteId);
  await core(
    call,
    {
      method: 'POST',
      path: `/api/v1/notes/${noteId}/proposals`,
      body: {
        body_md: input.bodyMd,
        reason: input.reason,
        ...(input.baseVersion !== undefined ? { base_version: input.baseVersion } : {}),
      },
    },
    'Vorschlag konnte nicht eingereicht werden',
    [200, 201]
  );
}
