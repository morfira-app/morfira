import type { NotebookSectionColor } from '@morfira/zod-schemas';
import { api } from '../../../lib/api-client.js';
import type {
  NotebookEntry,
  NotebookFolder,
  NotebookNote,
  Sichtbarkeit,
} from './notebook-model.js';

/** The notebook's facade (ADR 0380): every request names page and element. */
export interface NotebookRef {
  appId: number;
  pageId: number;
  elementId: number;
  /** Record at the place of work (ADR 0384) — resolved token; empty = table. */
  recordKey?: string;
}

export type Panel = 'revisions' | 'proposals' | 'related' | 'mentions';

export interface NotebookList {
  configured: boolean;
  notes: NotebookEntry[];
  /** Created sections, also empty ones (Core ADR-067). */
  folders: NotebookFolder[];
}

const basis = (r: NotebookRef) => `/api/apps/${r.appId}/knowledge/notebook/notes`;
const q = (r: NotebookRef) =>
  `pageId=${r.pageId}&elementId=${r.elementId}` +
  (r.recordKey ? `&recordKey=${encodeURIComponent(r.recordKey)}` : '');
const el = (r: NotebookRef) => ({
  pageId: r.pageId,
  elementId: r.elementId,
  ...(r.recordKey ? { recordKey: r.recordKey } : {}),
});

export async function listNotes(
  r: NotebookRef,
  visibility?: Sichtbarkeit,
  tag?: string
): Promise<NotebookList> {
  const v = visibility ? `&visibility=${visibility}` : '';
  const s = tag ? `&tag=${encodeURIComponent(tag)}` : '';
  return (await api.get<{ data: NotebookList }>(`${basis(r)}?${q(r)}${v}${s}`)).data;
}

export async function readNote(r: NotebookRef, id: string): Promise<NotebookNote> {
  return (await api.get<{ data: NotebookNote }>(`${basis(r)}/${id}?${q(r)}`)).data;
}

export async function createNote(
  r: NotebookRef,
  input: { title: string; folder?: string; visibility?: Sichtbarkeit }
): Promise<NotebookEntry> {
  return (await api.post<{ data: NotebookEntry }>(basis(r), { ...el(r), ...input })).data;
}

export interface Saved {
  version: number | null;
  indexError: string | null;
  title: string;
  folder: string | null;
  visibility: Sichtbarkeit;
  aiAssisted?: boolean;
}

export async function updateNote(
  r: NotebookRef,
  id: string,
  input: {
    bodyMd?: string;
    baseVersion?: number;
    title?: string;
    folder?: string;
    visibility?: Sichtbarkeit;
    /** Text from the writing aid went into this save (ADR 0619). */
    aiAssisted?: boolean;
  }
): Promise<Saved> {
  return (await api.put<{ data: Saved }>(`${basis(r)}/${id}`, { ...el(r), ...input })).data;
}

/** Report presence (ADR 0520) — what comes back are the others on this page. */
export async function beatPresence(
  r: NotebookRef,
  id: string,
  editing: boolean
): Promise<{ username: string; editing: boolean }[]> {
  return (
    await api.post<{ data: { others: { username: string; editing: boolean }[] } }>(
      `${basis(r)}/${id}/presence`,
      { ...el(r), editing }
    )
  ).data.others;
}

export async function leavePresence(r: NotebookRef, id: string): Promise<void> {
  await api.delete(`${basis(r)}/${id}/presence?${q(r)}`);
}

// ── Comments on text passages (ADR 0521) ─────────────────────────────────────────────────────

export interface NotebookComment {
  id: string;
  noteId: string;
  author: string;
  body: string;
  /** The commented wording — `null`: the comment applies to the whole page. */
  quote: string | null;
  parentId: string | null;
  createdAt: string;
  updatedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  canEdit: boolean;
  canResolve: boolean;
}

export async function listComments(r: NotebookRef, id: string): Promise<NotebookComment[]> {
  return (await api.get<{ data: NotebookComment[] }>(`${basis(r)}/${id}/comments?${q(r)}`)).data;
}

export async function addComment(
  r: NotebookRef,
  id: string,
  comment: { body: string; quote?: string; parentId?: string }
): Promise<NotebookComment> {
  return (
    await api.post<{ data: NotebookComment }>(`${basis(r)}/${id}/comments`, {
      ...el(r),
      ...comment,
    })
  ).data;
}

export async function updateComment(
  r: NotebookRef,
  id: string,
  commentId: string,
  change: { body?: string; resolved?: boolean }
): Promise<NotebookComment> {
  return (
    await api.patch<{ data: NotebookComment }>(`${basis(r)}/${id}/comments/${commentId}`, {
      ...el(r),
      ...change,
    })
  ).data;
}

export async function deleteComment(r: NotebookRef, id: string, commentId: string): Promise<void> {
  await api.delete(`${basis(r)}/${id}/comments/${commentId}?${q(r)}`);
}

export async function deleteNote(r: NotebookRef, id: string): Promise<void> {
  await api.delete(`${basis(r)}/${id}?${q(r)}`);
}

export async function loadPanel(
  r: NotebookRef,
  id: string,
  panel: Panel
): Promise<Record<string, unknown>[]> {
  return (
    await api.get<{ data: Record<string, unknown>[] }>(`${basis(r)}/${id}/panel/${panel}?${q(r)}`)
  ).data;
}

/** A node in the page's network (ADR 0530) — `missing`: the link stands in the text, the page is missing. */
export interface NotebookGraphNode {
  id: string;
  title: string;
  folder: string | null;
  missing: boolean;
}

export interface NotebookGraph {
  center: string;
  nodes: NotebookGraphNode[];
  edges: { from: string; to: string }[];
}

/** The surroundings of a page up to `depth` steps, trimmed to the notebook's area. */
export async function loadGraph(r: NotebookRef, id: string, depth: 1 | 2): Promise<NotebookGraph> {
  return (await api.get<{ data: NotebookGraph }>(`${basis(r)}/${id}/graph?${q(r)}&depth=${depth}`))
    .data;
}

export async function restoreRevision(r: NotebookRef, id: string, version: number): Promise<void> {
  await api.post(`${basis(r)}/${id}/revisions/${version}/restore`, el(r));
}

export async function linkNote(
  r: NotebookRef,
  id: string,
  title: string,
  mode: 'mention' | 'see_also'
): Promise<void> {
  await api.post(`${basis(r)}/${id}/links`, { ...el(r), title, mode });
}

// ── Order (phase 3; Core ADR-067) ───────────────────────────────────────────────────────────

const ordnung = (r: NotebookRef) => `/api/apps/${r.appId}/knowledge/notebook`;

export async function createFolder(r: NotebookRef, path: string): Promise<void> {
  await api.post(`${ordnung(r)}/folders`, { ...el(r), path });
}

export async function deleteFolder(r: NotebookRef, path: string): Promise<void> {
  await api.delete(`${ordnung(r)}/folders?${q(r)}&path=${encodeURIComponent(path)}`);
}

export async function renameFolder(
  r: NotebookRef,
  from: string,
  to: string
): Promise<{ path: string; notes: number }> {
  return (
    await api.post<{ data: { path: string; notes: number } }>(`${ordnung(r)}/folders/rename`, {
      ...el(r),
      from,
      to,
    })
  ).data;
}

/** Color and icon of a section (ADR 0529) — `null` deletes. */
export async function styleFolder(
  r: NotebookRef,
  path: string,
  style: { color: NotebookSectionColor | null; icon: string | null }
): Promise<void> {
  await api.put(`${ordnung(r)}/folders/style`, { ...el(r), path, ...style });
}

export async function orderFolders(r: NotebookRef, paths: string[]): Promise<void> {
  await api.put(`${ordnung(r)}/folders/order`, { ...el(r), paths });
}

export async function orderNotes(
  r: NotebookRef,
  folder: string | null,
  items: { id: string; indent: number }[]
): Promise<void> {
  await api.put(`${ordnung(r)}/order`, { ...el(r), folder: folder ?? '', items });
}

/**
 * Move a page with its subpages into a section and arrange it there (ADR 0524) — one
 * call, one transaction. `versions` names the new version of each page that moved.
 */
export async function moveBlock(
  r: NotebookRef,
  folder: string | null,
  ids: string[],
  items: { id: string; indent: number }[]
): Promise<{ moved: number; versions: Record<string, number> }> {
  return (
    await api.post<{ data: { moved: number; versions: Record<string, number> } }>(
      `${ordnung(r)}/move-block`,
      { ...el(r), folder: folder ?? '', ids, items }
    )
  ).data;
}

// ── Filing mail (ADR 0525, Core ADR-090) ───────────────────────────────────────────────────

export interface FiledMail {
  duplicate: boolean;
  note: { id: string; title: string; folder: string | null };
  attachments: string[];
  original: string | null;
  skipped: { name: string; reason: string }[];
}

/** File a mail (.eml/.msg) as a note — Core reads it, Apps only passes it through. */
export async function fileMail(
  r: NotebookRef,
  file: File,
  opts: { folder: string | null; visibility: Sichtbarkeit }
): Promise<FiledMail> {
  const such =
    `${q(r)}&visibility=${opts.visibility}&filename=${encodeURIComponent(file.name)}` +
    (opts.folder ? `&folder=${encodeURIComponent(opts.folder)}` : '');
  return (await api.postFile<{ data: FiledMail }>(`${ordnung(r)}/mail?${such}`, file)).data;
}

// ── Convenience (phase 4; Core ADR-068) ─────────────────────────────────────────────────────

export interface NotebookHit {
  id: string;
  title: string;
  folder: string | null;
  snippet: string;
}

export interface NotebookTask {
  id: string;
  title: string;
  folder: string | null;
  line: number;
  text: string;
}

export async function searchNotes(r: NotebookRef, frage: string): Promise<NotebookHit[]> {
  return (
    await api.get<{ data: NotebookHit[] }>(
      `${ordnung(r)}/search?${q(r)}&q=${encodeURIComponent(frage)}`
    )
  ).data;
}

export async function listTasks(r: NotebookRef): Promise<NotebookTask[]> {
  return (await api.get<{ data: NotebookTask[] }>(`${ordnung(r)}/tasks?${q(r)}`)).data;
}

export async function toggleTask(
  r: NotebookRef,
  id: string,
  task: { line: number; text: string; done: boolean }
): Promise<void> {
  await api.post(`${basis(r)}/${id}/tasks/toggle`, { ...el(r), ...task });
}

export async function listTemplates(r: NotebookRef): Promise<{ title: string }[]> {
  return (await api.get<{ data: { title: string }[] }>(`${ordnung(r)}/templates?${q(r)}`)).data;
}

export async function createFromTemplate(
  r: NotebookRef,
  input: { template: string; title: string; folder?: string; visibility?: Sichtbarkeit }
): Promise<NotebookEntry> {
  return (
    await api.post<{ data: NotebookEntry }>(`${ordnung(r)}/from-template`, { ...el(r), ...input })
  ).data;
}

export async function dailyNote(r: NotebookRef): Promise<NotebookEntry> {
  return (await api.post<{ data: NotebookEntry }>(`${ordnung(r)}/daily`, el(r))).data;
}

// ── Parity with the old notes page (phase 6, ADR 0385) ──────────────────────────────────────

export async function readRevision(
  r: NotebookRef,
  id: string,
  version: number
): Promise<{ version: number; bodyMd: string; currentBodyMd: string }> {
  return (
    await api.get<{ data: { version: number; bodyMd: string; currentBodyMd: string } }>(
      `${basis(r)}/${id}/revisions/${version}?${q(r)}`
    )
  ).data;
}

export async function setStewardship(
  r: NotebookRef,
  id: string,
  input: { stewardUser?: string; stewardGroup?: string; reviewIntervalDays?: number | null }
): Promise<void> {
  await api.put(`${basis(r)}/${id}/stewardship`, { ...el(r), ...input });
}

export async function claimStewardship(r: NotebookRef, id: string): Promise<void> {
  await api.post(`${basis(r)}/${id}/stewardship/claim`, el(r));
}

export async function proposeChange(
  r: NotebookRef,
  id: string,
  input: { bodyMd: string; reason: string; baseVersion?: number }
): Promise<void> {
  await api.post(`${basis(r)}/${id}/proposals`, { ...el(r), ...input });
}

// ── Import of a vault (ADR 0503, Core ADR-077) ────────────────────────────────────────────────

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

export type ImportProfile = 'auto' | 'obsidian' | 'notion' | 'logseq' | 'joplin' | 'evernote';

export interface ImportPreview {
  /** Applied profile (Core ADR-082) — for “auto” the detected one. */
  profile: ImportProfile;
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
  /** Target folder relative to the area; `null` = top level. */
  folder: string | null;
  visibility: Sichtbarkeit;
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

const importBasis = (r: NotebookRef) => `/api/apps/${r.appId}/knowledge/notebook/imports`;

export async function listImports(r: NotebookRef): Promise<NotebookImport[]> {
  return (await api.get<{ data: NotebookImport[] }>(`${importBasis(r)}?${q(r)}`)).data;
}

export async function createImport(
  r: NotebookRef,
  input: { name: string; folder?: string; visibility?: Sichtbarkeit; profile?: ImportProfile }
): Promise<NotebookImport> {
  return (await api.post<{ data: NotebookImport }>(importBasis(r), { ...el(r), ...input })).data;
}

export async function readImport(r: NotebookRef, id: string): Promise<NotebookImport> {
  return (await api.get<{ data: NotebookImport }>(`${importBasis(r)}/${id}?${q(r)}`)).data;
}

export async function uploadImportPart(
  r: NotebookRef,
  id: string,
  index: number,
  part: Blob,
  signal?: AbortSignal
): Promise<NotebookImport> {
  const bytes = new Blob([part], { type: 'application/octet-stream' });
  return (
    await api.postFile<{ data: NotebookImport }>(
      `${importBasis(r)}/${id}/parts?${q(r)}&index=${index}`,
      bytes,
      signal
    )
  ).data;
}

export async function stepImport(
  r: NotebookRef,
  id: string,
  step: 'prepare' | 'start' | 'cancel' | 'undo'
): Promise<NotebookImport> {
  return (await api.post<{ data: NotebookImport }>(`${importBasis(r)}/${id}/${step}`, el(r))).data;
}

// ── Tidying up (ADR 0504, Core ADR-078) ─────────────────────────────────────────────────────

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

const tidyBasis = (r: NotebookRef) => `/api/apps/${r.appId}/knowledge/notebook`;

export async function listTags(r: NotebookRef): Promise<TagCount[]> {
  return (await api.get<{ data: TagCount[] }>(`${tidyBasis(r)}/tags?${q(r)}`)).data;
}

export async function renameTag(r: NotebookRef, oldTag: string, newTag: string): Promise<TagSweep> {
  return (
    await api.post<{ data: TagSweep }>(`${tidyBasis(r)}/tags/rename`, {
      ...el(r),
      old: oldTag,
      new: newTag,
    })
  ).data;
}

export async function removeTag(r: NotebookRef, tag: string): Promise<TagSweep> {
  return (await api.post<{ data: TagSweep }>(`${tidyBasis(r)}/tags/remove`, { ...el(r), tag }))
    .data;
}

export async function bulkNotes(
  r: NotebookRef,
  input: {
    ids: string[];
    action: BulkAction;
    folder?: string;
    tag?: string;
    stewardUser?: string;
  }
): Promise<BulkResult> {
  return (await api.post<{ data: BulkResult }>(`${tidyBasis(r)}/bulk`, { ...el(r), ...input }))
    .data;
}

// ── Restructuring (ADR 0505, Core ADR-079) ──────────────────────────────────────────────────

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

export async function mergeNotes(
  r: NotebookRef,
  targetId: string,
  sourceId: string
): Promise<MergeResult> {
  return (
    await api.post<{ data: MergeResult }>(`${basis(r)}/${targetId}/merge`, { ...el(r), sourceId })
  ).data;
}

export async function extractSection(
  r: NotebookRef,
  noteId: string,
  input: { heading: string; occurrence: number; title?: string }
): Promise<ExtractResult> {
  return (
    await api.post<{ data: ExtractResult }>(`${basis(r)}/${noteId}/extract`, { ...el(r), ...input })
  ).data;
}

// ── Between areas (ADR 0506, Core ADR-080) ──────────────────────────────────────────────────

export interface MoveReport {
  from: string;
  to: string;
  folder: string | null;
  incomingLeft: { id: string; title: string }[];
  incomingElsewhere: number;
  outgoingUnresolved: string[];
  attachmentsMoved: number | null;
}

export async function moveTargets(r: NotebookRef): Promise<string[]> {
  return (
    await api.get<{ data: { targets: string[] } }>(
      `/api/apps/${r.appId}/knowledge/notebook/move-targets?${q(r)}`
    )
  ).data.targets;
}

export async function moveToCollection(
  r: NotebookRef,
  noteId: string,
  input: { collection: string; folder?: string; preview?: boolean }
): Promise<MoveReport> {
  return (
    await api.post<{ data: MoveReport }>(`${basis(r)}/${noteId}/move-collection`, {
      ...el(r),
      ...input,
    })
  ).data;
}

// ── Structure proposal (ADR 0507, Core ADR-081) ─────────────────────────────────────────────

export interface StructureItem {
  index: number;
  kind: 'move' | 'tag' | 'overview';
  status: 'open' | 'running' | 'accepted' | 'rejected';
  reason: string;
  folder: string | null;
  tag: string | null;
  title: string | null;
  intro: string | null;
  notes: { id: string; title: string }[];
  hidden: number;
  result: { done?: string[]; failed?: { id: string; message: string }[]; noteId?: string } | null;
}

export interface StructureProposal {
  id: string;
  folder: string | null;
  status: 'open' | 'closed';
  model: string | null;
  items: StructureItem[];
  dropped: string[];
}

const strukturBasis = (r: NotebookRef) => `/api/apps/${r.appId}/knowledge/notebook`;

export async function proposeStructure(
  r: NotebookRef,
  folder: string | null
): Promise<StructureProposal> {
  return (
    await api.post<{ data: StructureProposal }>(`${strukturBasis(r)}/structure`, {
      ...el(r),
      ...(folder ? { folder } : {}),
    })
  ).data;
}

export async function listStructure(r: NotebookRef): Promise<StructureProposal[]> {
  return (
    await api.get<{ data: StructureProposal[] }>(`${strukturBasis(r)}/structure-proposals?${q(r)}`)
  ).data;
}

export async function decideStructure(
  r: NotebookRef,
  proposalId: string,
  index: number,
  accept: boolean
): Promise<StructureProposal> {
  return (
    await api.post<{ data: StructureProposal }>(
      `${strukturBasis(r)}/structure-proposals/${proposalId}/items/${index}/${accept ? 'accept' : 'reject'}`,
      el(r)
    )
  ).data;
}
