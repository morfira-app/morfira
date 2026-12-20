import { Router, raw, type Request } from 'express';
import {
  notebookCreateSchema,
  notebookProposalSchema,
  notebookStewardshipSchema,
  type NotebookProposalInput,
  type NotebookStewardshipInput,
  notebookFromTemplateSchema,
  notebookTaskToggleSchema,
  type NotebookFromTemplateInput,
  type NotebookTaskToggleInput,
  notebookFolderOrderSchema,
  notebookFolderStyleSchema,
  notebookFolderRenameSchema,
  notebookFolderSchema,
  notebookOrderSchema,
  notebookBlockMoveSchema,
  type NotebookFolderInput,
  type NotebookFolderOrderInput,
  type NotebookFolderStyleInput,
  type NotebookFolderRenameInput,
  type NotebookOrderInput,
  type NotebookBlockMoveInput,
  notebookElementSchema,
  notebookPresenceSchema,
  type NotebookPresenceInput,
  notebookImportCreateSchema,
  type NotebookImportCreateInput,
  notebookLinkSchema,
  notebookBulkSchema,
  notebookExtractSchema,
  notebookMergeSchema,
  notebookMoveCollectionSchema,
  notebookStructureSchema,
  type NotebookStructureInput,
  type NotebookMoveCollectionInput,
  type NotebookExtractInput,
  type NotebookMergeInput,
  notebookTagRemoveSchema,
  notebookTagRenameSchema,
  type NotebookBulkInput,
  type NotebookTagRemoveInput,
  type NotebookTagRenameInput,
  notebookUpdateSchema,
  type NotebookCreateInput,
  type NotebookElementInput,
  type NotebookLinkInput,
  type NotebookUpdateInput,
} from '@morfira/zod-schemas';
import { buildContextTree, resolveLocale } from '../middleware/auth.js';
import { fileNotebookMail, MAIL_MAX_BYTES } from '../services/knowledge/notebook-mail.js';
import { AppError } from '../middleware/error-handler.js';
import { validateBody } from '../middleware/validate.js';
import { runtimeAiElement } from '../services/ai/element-context-sources.js';
import { applyAppVariables } from '../services/app-variables.js';
import {
  PANELS,
  claimNotebookStewardship,
  notebookRevision,
  proposeNotebookChange,
  setNotebookStewardship,
  createNotebookFromTemplate,
  notebookDaily,
  notebookTasks,
  notebookTemplates,
  searchNotebook,
  toggleNotebookTask,
  createNotebookFolder,
  createNotebookNote,
  deleteNotebookFolder,
  listNotebookFolders,
  orderNotebookFolders,
  styleNotebookFolder,
  orderNotebookNotes,
  moveNotebookBlock,
  renameNotebookFolder,
  deleteNotebookNote,
  linkNotebookNote,
  listNotebook,
  normalizeFolder,
  notebookConfigured,
  notebookGraph,
  notebookPanel,
  readNotebookNote,
  restoreNotebookRevision,
  updateNotebookNote,
  type NotebookCall,
  type Panel,
} from '../services/knowledge/notebook.js';
import { resolveTarget } from '../services/knowledge/context.js';
import {
  hasFreshReadCheck,
  notePresenceBeat,
  notePresenceLeave,
  rememberReadCheck,
} from '../services/knowledge/notebook-presence.js';
import { assertFeatureEnabled } from '../services/feature-flags.js';
import {
  IMPORT_PART_MAX_BYTES,
  createNotebookImport,
  listNotebookImports,
  readNotebookImport,
  stepNotebookImport,
  uploadNotebookImportPart,
  type ImportSchritt,
} from '../services/knowledge/notebook-import.js';
import { sichtbareSeiten } from '../services/seitenrecht/sichtbar.js';
import { moveNotebookNote, notebookMoveTargets } from '../services/knowledge/notebook-move.js';
import {
  decideNotebookStructure,
  listNotebookStructure,
  proposeNotebookStructure,
  readNotebookStructure,
} from '../services/knowledge/notebook-structure.js';
import { resolveTokens } from '@morfira/token-resolver';
import { recordRuntimeAiRun } from '../services/ai/ai-runs.js';
import { withAiBudgetNotice } from '../services/ai/ai-budget.js';
import { isAiConfigured } from '../services/ai/llm-client.js';
import { aiLimiter } from '../middleware/rate-limit.js';
import {
  extractNotebookSection,
  mergeNotebookNotes,
} from '../services/knowledge/notebook-restructure.js';
import {
  bulkNotebook,
  notebookTags,
  removeNotebookTag,
  renameNotebookTag,
} from '../services/knowledge/notebook-tidy.js';

/**
 * The notebook element (ADR 0380), mounted under
 * `/api/apps/:appId/knowledge/notebook` behind `requireAuth` + `requireAppAccess`.
 *
 * Every request names its element (`pageId`, `elementId`): it must be a `notebook` on a
 * visible page, and its scope (`scope`) limits what the facade reads and writes.
 * Writing is not possible if the page is read-only (ADR 0335) or the element carries `readOnly`.
 * What the human may see and change beyond that is decided by Core.
 */
export const knowledgeNotebookRouter = Router({ mergeParams: true });

const NOTEBOOK: ReadonlySet<string> = new Set(['notebook']);

function appIdVon(req: Request): number {
  const raw = req.params['appId'];
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  return n;
}

function zahl(raw: unknown): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n))
    throw new AppError(400, 'BAD_REQUEST', 'pageId and elementId are required');
  return n;
}

function noteIdVon(req: Request): string {
  const raw = req.params['noteId'];
  return String(Array.isArray(raw) ? raw[0] : (raw ?? ''));
}

/** The notebook of this request — with its scope and whether writing is allowed here. */
export async function notizbuch(
  req: Request,
  pageId: number,
  elementId: number,
  opts: { write?: boolean; recordKey?: string | undefined } = {}
): Promise<NotebookCall> {
  const appId = appIdVon(req);
  const sicht = await sichtbareSeiten(appId, req.auth!);
  const element = await runtimeAiElement(appId, pageId, elementId, NOTEBOOK, sicht);
  if (!element) throw new AppError(403, 'FORBIDDEN', 'This page does not offer a notebook');
  const config = (element.config ?? {}) as Record<string, unknown>;
  if (opts.write) {
    const nurLesen = sicht !== 'alle' && (sicht.nurLesen?.has(pageId) ?? false);
    if (nurLesen || config['readOnly'] === true) {
      throw new AppError(403, 'FORBIDDEN', 'This notebook is read-only here');
    }
  }
  const context = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(context, appId);
  const call: NotebookCall = { appId, context, scope: normalizeFolder(config['scope']), config };
  // At the place of work (ADR 0384): the table comes from the element — fixed, never from the request (the
  // mask is the permission). A fixed record key on the element wins; otherwise the one
  // sent along applies (resolved token like `${params.nr}`), as with `knowledge-context`.
  const tabelle = typeof config['collection'] === 'string' ? config['collection'].trim() : '';
  if (tabelle) {
    if (tabelle.includes('${')) {
      throw new AppError(400, 'BAD_REQUEST', 'The table of a notebook must be fixed');
    }
    const fest = typeof config['recordKey'] === 'string' ? config['recordKey'].trim() : '';
    const schluessel = fest && !fest.includes('${') ? fest : opts.recordKey;
    const feld =
      typeof config['field'] === 'string' && config['field'].trim()
        ? config['field'].trim()
        : undefined;
    call.anker = await resolveTarget(appId, tabelle, feld, schluessel || undefined);
  }
  return call;
}

export const ausAnfrage = (req: Request) =>
  [zahl(req.query['pageId']), zahl(req.query['elementId'])] as const;

/** The record key from the address (GET/DELETE) — empty = none. */
export function schluesselAus(req: Request): string | undefined {
  const raw = req.query['recordKey'];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

// GET /api/apps/:appId/knowledge/notebook/notes?pageId=&elementId=&visibility= — the pages.
knowledgeNotebookRouter.get('/notes', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  if (!(await notebookConfigured(call))) {
    res.json({ data: { configured: false, notes: [], folders: [] } });
    return;
  }
  const v = req.query['visibility'];
  const visibility = v === 'private' || v === 'shared' ? v : undefined;
  const rawTag = req.query['tag'];
  const tagRoh = Array.isArray(rawTag) ? rawTag[0] : rawTag;
  const tag = typeof tagRoh === 'string' && tagRoh.trim() ? tagRoh.trim() : undefined;
  const [notes, folders] = await Promise.all([
    listNotebook(call, visibility, tag),
    listNotebookFolders(call),
  ]);
  res.json({ data: { configured: true, notes, folders } });
});

// POST /api/apps/:appId/knowledge/notebook/notes — a new page in the scope.
knowledgeNotebookRouter.post('/notes', validateBody(notebookCreateSchema), async (req, res) => {
  const body = req.body as NotebookCreateInput;
  const call = await notizbuch(req, body.pageId, body.elementId, {
    write: true,
    recordKey: body.recordKey,
  });
  res.status(201).json({
    data: await createNotebookNote(call, {
      title: body.title,
      ...(body.folder !== undefined ? { folder: body.folder } : {}),
      ...(body.visibility ? { visibility: body.visibility } : {}),
    }),
  });
});

// GET /api/apps/:appId/knowledge/notebook/notes/:noteId?pageId=&elementId= — one page.
knowledgeNotebookRouter.get('/notes/:noteId', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  res.json({ data: await readNotebookNote(call, noteIdVon(req)) });
});

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/presence — report presence (ADR 0520).
// Response: who else has the page open and whether it is being written to there. No writing to the
// note — it also works on a notebook that is read-only. The names exist only for pages
// the human may read: Core checks that the first time, after that it applies for five minutes.
knowledgeNotebookRouter.post(
  '/notes/:noteId/presence',
  validateBody(notebookPresenceSchema),
  async (req, res) => {
    const body = req.body as NotebookPresenceInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { recordKey: body.recordKey });
    const noteId = noteIdVon(req);
    const username = req.auth!.username;
    if (!hasFreshReadCheck(username, noteId)) {
      await readNotebookNote(call, noteId);
      rememberReadCheck(username, noteId);
    }
    res.json({ data: { others: notePresenceBeat(noteId, username, body.editing) } });
  }
);

// DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId/presence?pageId=&elementId= — verlassen.
knowledgeNotebookRouter.delete('/notes/:noteId/presence', async (req, res) => {
  await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  notePresenceLeave(noteIdVon(req), req.auth!.username);
  res.status(204).end();
});

// PUT /api/apps/:appId/knowledge/notebook/notes/:noteId — speichern, umbenennen, verschieben, teilen.
knowledgeNotebookRouter.put(
  '/notes/:noteId',
  validateBody(notebookUpdateSchema),
  async (req, res) => {
    const body = req.body as NotebookUpdateInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.json({
      data: await updateNotebookNote(call, noteIdVon(req), {
        ...(body.bodyMd !== undefined ? { bodyMd: body.bodyMd } : {}),
        ...(body.baseVersion !== undefined ? { baseVersion: body.baseVersion } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.folder !== undefined ? { folder: body.folder } : {}),
        ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
        ...(body.aiAssisted === true ? { aiAssisted: true } : {}),
      }),
    });
  }
);

// DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId?pageId=&elementId= — to the trash.
knowledgeNotebookRouter.delete('/notes/:noteId', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), {
    write: true,
    recordKey: schluesselAus(req),
  });
  await deleteNotebookNote(call, noteIdVon(req));
  // With a body, not 204: the API client reads every response as JSON.
  res.json({ data: { deleted: true } });
});

// GET /api/apps/:appId/knowledge/notebook/notes/:noteId/panel/:panel?pageId=&elementId=
knowledgeNotebookRouter.get('/notes/:noteId/panel/:panel', async (req, res) => {
  const raw = req.params['panel'];
  const panel = String(Array.isArray(raw) ? raw[0] : raw);
  if (!(PANELS as readonly string[]).includes(panel)) {
    throw new AppError(400, 'BAD_REQUEST', `Unknown panel '${panel}'`);
  }
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  res.json({ data: await notebookPanel(call, noteIdVon(req), panel as Panel) });
});

// GET /api/apps/:appId/knowledge/notebook/notes/:noteId/graph?depth=&pageId=&elementId= — the
// surroundings of the page for the "Netz" (network) tab (ADR 0530), cut down to the element's scope.
knowledgeNotebookRouter.get('/notes/:noteId/graph', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  const depth = Number(req.query['depth'] ?? 1);
  res.json({ data: await notebookGraph(call, noteIdVon(req), depth) });
});

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/revisions/:version/restore
knowledgeNotebookRouter.post(
  '/notes/:noteId/revisions/:version/restore',
  validateBody(notebookElementSchema),
  async (req, res) => {
    const body = req.body as NotebookElementInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    const raw = req.params['version'];
    const version = Number(Array.isArray(raw) ? raw[0] : raw);
    if (!Number.isInteger(version) || version < 1) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid version');
    }
    await restoreNotebookRevision(call, noteIdVon(req), version);
    res.json({ data: { restored: version } });
  }
);

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/links — Verweis setzen.
knowledgeNotebookRouter.post(
  '/notes/:noteId/links',
  validateBody(notebookLinkSchema),
  async (req, res) => {
    const body = req.body as NotebookLinkInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    await linkNotebookNote(call, noteIdVon(req), { title: body.title, mode: body.mode });
    res.status(201).json({ data: { linked: body.title } });
  }
);

// ── Ordnung (Phase 3; Core ADR-067) ─────────────────────────────────────────────────────────

// POST /api/apps/:appId/knowledge/notebook/folders — create an (empty) section.
knowledgeNotebookRouter.post('/folders', validateBody(notebookFolderSchema), async (req, res) => {
  const body = req.body as NotebookFolderInput;
  const call = await notizbuch(req, body.pageId, body.elementId, {
    write: true,
    recordKey: body.recordKey,
  });
  await createNotebookFolder(call, body.path);
  res.status(201).json({ data: { path: body.path } });
});

// DELETE /api/apps/:appId/knowledge/notebook/folders?pageId=&elementId=&path= — only when empty.
knowledgeNotebookRouter.delete('/folders', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), {
    write: true,
    recordKey: schluesselAus(req),
  });
  const raw = req.query['path'];
  await deleteNotebookFolder(call, String(Array.isArray(raw) ? raw[0] : (raw ?? '')));
  res.json({ data: { deleted: true } });
});

// POST /api/apps/:appId/knowledge/notebook/folders/rename — including pages and subsections.
knowledgeNotebookRouter.post(
  '/folders/rename',
  validateBody(notebookFolderRenameSchema),
  async (req, res) => {
    const body = req.body as NotebookFolderRenameInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.json({ data: await renameNotebookFolder(call, body.from, body.to) });
  }
);

// PUT /api/apps/:appId/knowledge/notebook/folders/order — order of the sections.
knowledgeNotebookRouter.put(
  '/folders/order',
  validateBody(notebookFolderOrderSchema),
  async (req, res) => {
    const body = req.body as NotebookFolderOrderInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    await orderNotebookFolders(call, body.paths);
    res.json({ data: { ordered: body.paths.length } });
  }
);

// PUT /api/apps/:appId/knowledge/notebook/folders/style — color and icon of a section (ADR 0529).
knowledgeNotebookRouter.put(
  '/folders/style',
  validateBody(notebookFolderStyleSchema),
  async (req, res) => {
    const body = req.body as NotebookFolderStyleInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    await styleNotebookFolder(call, body.path, { color: body.color, icon: body.icon });
    res.json({ data: { path: body.path, color: body.color, icon: body.icon } });
  }
);

// PUT /api/apps/:appId/knowledge/notebook/order — order and indentation of the pages.
knowledgeNotebookRouter.put('/order', validateBody(notebookOrderSchema), async (req, res) => {
  const body = req.body as NotebookOrderInput;
  const call = await notizbuch(req, body.pageId, body.elementId, {
    write: true,
    recordKey: body.recordKey,
  });
  await orderNotebookNotes(call, body.folder, body.items);
  res.json({ data: { ordered: body.items.length } });
});

// POST /api/apps/:appId/knowledge/notebook/move-block — a page including subpages into a section.
knowledgeNotebookRouter.post(
  '/move-block',
  validateBody(notebookBlockMoveSchema),
  async (req, res) => {
    const body = req.body as NotebookBlockMoveInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.json({ data: await moveNotebookBlock(call, body.folder, body.ids, body.items) });
  }
);

// POST /api/apps/:appId/knowledge/notebook/mail?pageId=&elementId=&folder=&visibility=&filename=
// File an email (.eml/.msg, raw bytes) as a note (ADR 0525, Core ADR-090). Default "only for
// me": without an explicit `shared` the email stays private.
knowledgeNotebookRouter.post(
  '/mail',
  raw({ type: () => true, limit: MAIL_MAX_BYTES }),
  async (req, res) => {
    const call = await notizbuch(req, ...ausAnfrage(req), {
      write: true,
      recordKey: schluesselAus(req),
    });
    await assertFeatureEnabled('fileUploads'); // the same switch as every upload
    const q = (k: string) => {
      const v = req.query[k];
      return typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
    };
    const bytes = Buffer.isBuffer(req.body) ? (req.body as Buffer) : Buffer.alloc(0);
    const ordner = q('folder');
    res.status(201).json({
      data: await fileNotebookMail(call, bytes, {
        ...(ordner ? { folder: ordner } : {}),
        visibility: q('visibility') === 'shared' ? 'shared' : 'private',
        filename: q('filename'),
      }),
    });
  }
);

// ── Komfort (Phase 4; Core ADR-068) ─────────────────────────────────────────────────────────

// GET /api/apps/:appId/knowledge/notebook/search?pageId=&elementId=&q= — search in the scope.
knowledgeNotebookRouter.get('/search', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  const raw = req.query['q'];
  res.json({ data: await searchNotebook(call, String(Array.isArray(raw) ? raw[0] : (raw ?? ''))) });
});

// GET /api/apps/:appId/knowledge/notebook/tasks?pageId=&elementId= — open tasks in the scope.
knowledgeNotebookRouter.get('/tasks', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  res.json({ data: await notebookTasks(call) });
});

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/tasks/toggle — check off or reopen.
knowledgeNotebookRouter.post(
  '/notes/:noteId/tasks/toggle',
  validateBody(notebookTaskToggleSchema),
  async (req, res) => {
    const body = req.body as NotebookTaskToggleInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.json({
      data: await toggleNotebookTask(call, noteIdVon(req), {
        line: body.line,
        text: body.text,
        done: body.done,
      }),
    });
  }
);

// GET /api/apps/:appId/knowledge/notebook/templates?pageId=&elementId= — templates to choose from.
knowledgeNotebookRouter.get('/templates', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  res.json({ data: await notebookTemplates(call) });
});

// POST /api/apps/:appId/knowledge/notebook/from-template — a new page from a template in the scope.
knowledgeNotebookRouter.post(
  '/from-template',
  validateBody(notebookFromTemplateSchema),
  async (req, res) => {
    const body = req.body as NotebookFromTemplateInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.status(201).json({
      data: await createNotebookFromTemplate(call, {
        template: body.template,
        title: body.title,
        ...(body.folder !== undefined ? { folder: body.folder } : {}),
        ...(body.visibility ? { visibility: body.visibility } : {}),
      }),
    });
  }
);

// POST /api/apps/:appId/knowledge/notebook/daily — the note of the day (only without a scope).
knowledgeNotebookRouter.post('/daily', validateBody(notebookElementSchema), async (req, res) => {
  const body = req.body as NotebookElementInput;
  const call = await notizbuch(req, body.pageId, body.elementId, {
    write: true,
    recordKey: body.recordKey,
  });
  res.json({ data: await notebookDaily(call) });
});

// ── Import of a vault (ADR 0503, Core ADR-077) ───────────────────────────────────────────────

function importIdVon(req: Request): string {
  const raw = req.params['importId'];
  return String(Array.isArray(raw) ? raw[0] : (raw ?? ''));
}

// GET /api/apps/:appId/knowledge/notebook/imports?pageId=&elementId= — your own runs in the scope.
knowledgeNotebookRouter.get('/imports', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req));
  res.json({ data: await listNotebookImports(call) });
});

// POST /api/apps/:appId/knowledge/notebook/imports — create a run (then upload parts).
knowledgeNotebookRouter.post(
  '/imports',
  validateBody(notebookImportCreateSchema),
  async (req, res) => {
    const body = req.body as NotebookImportCreateInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
    await assertFeatureEnabled('fileUploads'); // the same switch as every end-user upload
    res.status(201).json({
      data: await createNotebookImport(call, {
        name: body.name,
        ...(body.folder !== undefined ? { folder: body.folder } : {}),
        ...(body.visibility ? { visibility: body.visibility } : {}),
        ...(body.profile ? { profile: body.profile } : {}),
      }),
    });
  }
);

// GET /api/apps/:appId/knowledge/notebook/imports/:importId?pageId=&elementId= — state and progress.
knowledgeNotebookRouter.get('/imports/:importId', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req));
  res.json({ data: await readNotebookImport(call, importIdVon(req)) });
});

// POST /api/apps/:appId/knowledge/notebook/imports/:importId/parts?pageId=&elementId=&index=
// One part of the ZIP, raw bytes. The transport limit is just above the part; the actual
// limit is enforced by Core (per part and for the whole upload).
knowledgeNotebookRouter.post(
  '/imports/:importId/parts',
  raw({ type: () => true, limit: IMPORT_PART_MAX_BYTES + 64 * 1024 }),
  async (req, res) => {
    const call = await notizbuch(req, ...ausAnfrage(req), { write: true });
    await assertFeatureEnabled('fileUploads');
    const rawIndex = req.query['index'];
    const index = Number(Array.isArray(rawIndex) ? rawIndex[0] : rawIndex);
    if (!Number.isInteger(index) || index < 0) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid part index');
    }
    const bytes = Buffer.isBuffer(req.body) ? (req.body as Buffer) : Buffer.alloc(0);
    res.json({ data: await uploadNotebookImportPart(call, importIdVon(req), index, bytes) });
  }
);

const SCHRITTE: readonly ImportSchritt[] = ['prepare', 'start', 'cancel', 'undo'];
for (const schritt of SCHRITTE) {
  // POST /api/apps/:appId/knowledge/notebook/imports/:importId/{prepare|start|cancel|undo}
  knowledgeNotebookRouter.post(
    `/imports/:importId/${schritt}`,
    validateBody(notebookElementSchema),
    async (req, res) => {
      const body = req.body as NotebookElementInput;
      const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
      res.json({ data: await stepNotebookImport(call, importIdVon(req), schritt) });
    }
  );
}

// ── Tidying up (ADR 0504, Core ADR-078) ─────────────────────────────────────────────────────

// GET /api/apps/:appId/knowledge/notebook/tags?pageId=&elementId= — tags in the scope.
knowledgeNotebookRouter.get('/tags', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req));
  res.json({ data: await notebookTags(call) });
});

// POST /api/apps/:appId/knowledge/notebook/tags/rename — rename or merge (batch).
knowledgeNotebookRouter.post(
  '/tags/rename',
  validateBody(notebookTagRenameSchema),
  async (req, res) => {
    const body = req.body as NotebookTagRenameInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
    res.json({ data: await renameNotebookTag(call, body.old, body.new) });
  }
);

// POST /api/apps/:appId/knowledge/notebook/tags/remove — remove a tag (batch).
knowledgeNotebookRouter.post(
  '/tags/remove',
  validateBody(notebookTagRemoveSchema),
  async (req, res) => {
    const body = req.body as NotebookTagRemoveInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
    res.json({ data: await removeNotebookTag(call, body.tag) });
  }
);

// POST /api/apps/:appId/knowledge/notebook/bulk — dieselbe Änderung an mehreren Seiten.
knowledgeNotebookRouter.post('/bulk', validateBody(notebookBulkSchema), async (req, res) => {
  const body = req.body as NotebookBulkInput;
  const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
  res.json({
    data: await bulkNotebook(call, {
      ids: body.ids,
      action: body.action,
      ...(body.folder !== undefined ? { folder: body.folder } : {}),
      ...(body.tag !== undefined ? { tag: body.tag } : {}),
      ...(body.stewardUser ? { stewardUser: body.stewardUser } : {}),
      ...(body.stewardGroup ? { stewardGroup: body.stewardGroup } : {}),
    }),
  });
});

// ── Restructuring (ADR 0505, Core ADR-079) ─────────────────────────────────────────────────

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/merge — another page into this one.
knowledgeNotebookRouter.post(
  '/notes/:noteId/merge',
  validateBody(notebookMergeSchema),
  async (req, res) => {
    const body = req.body as NotebookMergeInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.json({
      data: await mergeNotebookNotes(call, noteIdVon(req), {
        sourceId: body.sourceId,
        ...(body.targetVersion !== undefined ? { targetVersion: body.targetVersion } : {}),
        ...(body.sourceVersion !== undefined ? { sourceVersion: body.sourceVersion } : {}),
      }),
    });
  }
);

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/extract — split out a section.
knowledgeNotebookRouter.post(
  '/notes/:noteId/extract',
  validateBody(notebookExtractSchema),
  async (req, res) => {
    const body = req.body as NotebookExtractInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    res.status(201).json({
      data: await extractNotebookSection(call, noteIdVon(req), {
        heading: body.heading,
        ...(body.occurrence !== undefined ? { occurrence: body.occurrence } : {}),
        ...(body.title ? { title: body.title } : {}),
        ...(body.version !== undefined ? { version: body.version } : {}),
      }),
    });
  }
);

// ── Between areas (ADR 0506, Core ADR-080) ──────────────────────────────────────────────────

// GET /api/apps/:appId/knowledge/notebook/move-targets?pageId=&elementId= — erlaubte Zielbereiche.
knowledgeNotebookRouter.get('/move-targets', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req));
  res.json({ data: { targets: await notebookMoveTargets(call) } });
});

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/move-collection — move (or preview).
knowledgeNotebookRouter.post(
  '/notes/:noteId/move-collection',
  validateBody(notebookMoveCollectionSchema),
  async (req, res) => {
    const body = req.body as NotebookMoveCollectionInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
    res.json({
      data: await moveNotebookNote(call, noteIdVon(req), {
        collection: body.collection,
        ...(body.folder !== undefined ? { folder: body.folder } : {}),
        ...(body.version !== undefined ? { version: body.version } : {}),
        ...(body.preview ? { preview: true } : {}),
      }),
    });
  }
);

// ── Structure proposal (ADR 0507, Core ADR-081) ─────────────────────────────────────────────

const strukturLimiter = aiLimiter();

function proposalIdVon(req: Request): string {
  const raw = req.params['proposalId'];
  return String(Array.isArray(raw) ? raw[0] : (raw ?? ''));
}

// POST /api/apps/:appId/knowledge/notebook/structure — have a section organized (AI).
// Like the AI help (ADR 0343/0385): only with `aiAssist` on the element, the model from its `aiModel`
// (app variables substituted on the server) — none of it travels from the browser. The run is an `ai_run`.
knowledgeNotebookRouter.post(
  '/structure',
  strukturLimiter,
  validateBody(notebookStructureSchema),
  async (req, res) => {
    const body = req.body as NotebookStructureInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
    if (call.config?.['aiAssist'] !== true) {
      throw new AppError(403, 'FORBIDDEN', 'This notebook does not offer AI help');
    }
    if (!(await isAiConfigured({ appId: call.appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }
    const vorlage = call.config?.['aiModel'];
    const model =
      typeof vorlage === 'string' && vorlage.trim() !== ''
        ? resolveTokens(vorlage, call.context).trim() || undefined
        : undefined;
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        { appId: call.appId, username: req.auth!.username, kind: 'write', budget: 1, model },
        () =>
          proposeNotebookStructure(call, body.folder !== undefined ? { folder: body.folder } : {}, {
            model,
            sprache: resolveLocale(req),
          }),
        () => ({ iterations: 1 })
      )
    );
    res.status(201).json({ data: { ...result, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// GET /api/apps/:appId/knowledge/notebook/structure-proposals?pageId=&elementId= — open ones in the scope.
knowledgeNotebookRouter.get('/structure-proposals', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req));
  res.json({ data: await listNotebookStructure(call) });
});

// GET /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId?pageId=&elementId=
knowledgeNotebookRouter.get('/structure-proposals/:proposalId', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req));
  res.json({ data: await readNotebookStructure(call, proposalIdVon(req)) });
});

for (const entscheidung of ['accept', 'reject'] as const) {
  // POST …/structure-proposals/:proposalId/items/:index/{accept|reject}
  knowledgeNotebookRouter.post(
    `/structure-proposals/:proposalId/items/:index/${entscheidung}`,
    validateBody(notebookElementSchema),
    async (req, res) => {
      const body = req.body as NotebookElementInput;
      const call = await notizbuch(req, body.pageId, body.elementId, { write: true });
      const rawIndex = req.params['index'];
      const index = Number(Array.isArray(rawIndex) ? rawIndex[0] : rawIndex);
      if (!Number.isInteger(index) || index < 0) {
        throw new AppError(400, 'BAD_REQUEST', 'Invalid item index');
      }
      res.json({
        data: await decideNotebookStructure(
          call,
          proposalIdVon(req),
          index,
          entscheidung === 'accept'
        ),
      });
    }
  );
}

// ── Parity with the old notes page (phase 6, ADR 0385) ──────────────────────────────────────

// GET /api/apps/:appId/knowledge/notebook/notes/:noteId/revisions/:version — for the comparison.
knowledgeNotebookRouter.get('/notes/:noteId/revisions/:version', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  const raw = req.params['version'];
  const version = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(version) || version < 1) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid version');
  }
  res.json({ data: await notebookRevision(call, noteIdVon(req), version) });
});

// PUT /api/apps/:appId/knowledge/notebook/notes/:noteId/stewardship — responsibility, review deadline.
knowledgeNotebookRouter.put(
  '/notes/:noteId/stewardship',
  validateBody(notebookStewardshipSchema),
  async (req, res) => {
    const body = req.body as NotebookStewardshipInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    await setNotebookStewardship(call, noteIdVon(req), {
      ...(body.stewardUser ? { stewardUser: body.stewardUser } : {}),
      ...(body.stewardGroup ? { stewardGroup: body.stewardGroup } : {}),
      reviewIntervalDays: body.reviewIntervalDays ?? null,
    });
    res.json({ data: { saved: true } });
  }
);

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/stewardship/claim — „Ich kümmere mich“.
knowledgeNotebookRouter.post(
  '/notes/:noteId/stewardship/claim',
  validateBody(notebookElementSchema),
  async (req, res) => {
    const body = req.body as NotebookElementInput;
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    await claimNotebookStewardship(call, noteIdVon(req));
    res.json({ data: { claimed: true } });
  }
);

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/proposals — Vorschlag einreichen.
knowledgeNotebookRouter.post(
  '/notes/:noteId/proposals',
  validateBody(notebookProposalSchema),
  async (req, res) => {
    const body = req.body as NotebookProposalInput;
    // Suggesting is not writing to the note — but not on a read-only page either.
    const call = await notizbuch(req, body.pageId, body.elementId, {
      write: true,
      recordKey: body.recordKey,
    });
    await proposeNotebookChange(call, noteIdVon(req), {
      bodyMd: body.bodyMd,
      reason: body.reason,
      baseVersion: body.baseVersion,
    });
    res.status(201).json({ data: { proposed: true } });
  }
);
