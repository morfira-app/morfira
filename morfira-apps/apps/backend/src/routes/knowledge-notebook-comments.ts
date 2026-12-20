import { Router, type Request } from 'express';
import {
  notebookCommentCreateSchema,
  notebookCommentUpdateSchema,
  type NotebookCommentCreateInput,
  type NotebookCommentUpdateInput,
} from '@morfira/zod-schemas';
import { validateBody } from '../middleware/validate.js';
import {
  createNotebookComment,
  deleteNotebookComment,
  listNotebookComments,
  updateNotebookComment,
} from '../services/knowledge/notebook-comments.js';
import { ausAnfrage, notizbuch, schluesselAus } from './knowledge-notebook.js';

/**
 * Comments on text passages of a note (ADR 0521, Core ADR-088), mounted next to the notebook
 * under `/api/apps/:appId/knowledge/notebook` behind `requireAuth` + `requireAppAccess`.
 *
 * The same element check as every notebook route (`notizbuch()`: a `notebook` on a
 * visible page, its scope limits the notes) — but **without** `write`: commenting is
 * not writing to the note. It also works on a page that is read-only (ADR 0335), and
 * in an element with `readOnly`. Whether the human may read the note and what they may change on a
 * comment is decided by Core.
 */
export const knowledgeNotebookCommentsRouter = Router({ mergeParams: true });

function parameter(req: Request, name: string): string {
  const raw = req.params[name];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

// GET /api/apps/:appId/knowledge/notebook/notes/:noteId/comments?pageId=&elementId= — oldest first.
knowledgeNotebookCommentsRouter.get('/notes/:noteId/comments', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  res.json({ data: await listNotebookComments(call, parameter(req, 'noteId')) });
});

// POST /api/apps/:appId/knowledge/notebook/notes/:noteId/comments — comment or reply.
knowledgeNotebookCommentsRouter.post(
  '/notes/:noteId/comments',
  validateBody(notebookCommentCreateSchema),
  async (req, res) => {
    const body = req.body as NotebookCommentCreateInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { recordKey: body.recordKey });
    res.status(201).json({
      data: await createNotebookComment(call, parameter(req, 'noteId'), {
        body: body.body,
        quote: body.quote,
        parentId: body.parentId,
      }),
    });
  }
);

// PATCH /api/apps/:appId/knowledge/notebook/notes/:noteId/comments/:commentId — text and/or resolved.
knowledgeNotebookCommentsRouter.patch(
  '/notes/:noteId/comments/:commentId',
  validateBody(notebookCommentUpdateSchema),
  async (req, res) => {
    const body = req.body as NotebookCommentUpdateInput;
    const call = await notizbuch(req, body.pageId, body.elementId, { recordKey: body.recordKey });
    res.json({
      data: await updateNotebookComment(
        call,
        parameter(req, 'noteId'),
        parameter(req, 'commentId'),
        { body: body.body, resolved: body.resolved }
      ),
    });
  }
);

// DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId/comments/:commentId?pageId=&elementId=
knowledgeNotebookCommentsRouter.delete('/notes/:noteId/comments/:commentId', async (req, res) => {
  const call = await notizbuch(req, ...ausAnfrage(req), { recordKey: schluesselAus(req) });
  await deleteNotebookComment(call, parameter(req, 'noteId'), parameter(req, 'commentId'));
  // With a body, not 204: the API client reads every response as JSON.
  res.json({ data: { ok: true } });
});
