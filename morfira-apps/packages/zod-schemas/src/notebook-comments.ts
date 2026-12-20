import { z } from 'zod';
import { notebookElementSchema } from './notebook.js';

/**
 * Comments on text passages of a note (ADR 0521, Core ADR-088). The comment sits next to the
 * text and attaches to its passage via a quote. Like every request of the notebook, this one also names
 * its element (`pageId`, `elementId`, optionally `recordKey`) — in the body when creating and changing,
 * in the address when reading and deleting.
 */

/** The same limits as in Core (`knowledge/comments.py`). */
export const NOTEBOOK_COMMENT_MAX = 4000;
export const NOTEBOOK_COMMENT_QUOTE_MAX = 500;

const commentBody = z.string().trim().min(1).max(NOTEBOOK_COMMENT_MAX);

/** Comment on a text passage (`quote`) or reply to a comment (`parentId`). */
export const notebookCommentCreateSchema = notebookElementSchema.extend({
  body: commentBody,
  /** The commented wording; empty or omitted means the comment applies to the whole note. */
  quote: z.string().trim().max(NOTEBOOK_COMMENT_QUOTE_MAX).optional(),
  parentId: z.string().uuid().optional(),
});
export type NotebookCommentCreateInput = z.infer<typeof notebookCommentCreateSchema>;

/** Change the text and/or resolve or reopen — only what is sent along. */
export const notebookCommentUpdateSchema = notebookElementSchema
  .extend({
    body: commentBody.optional(),
    resolved: z.boolean().optional(),
  })
  .refine((b) => b.body !== undefined || b.resolved !== undefined, {
    message: 'Nothing to change',
  });
export type NotebookCommentUpdateInput = z.infer<typeof notebookCommentUpdateSchema>;

/** A comment as the facade delivers it. */
export const notebookCommentSchema = z.object({
  id: z.string(),
  noteId: z.string(),
  author: z.string(),
  body: z.string(),
  quote: z.string().nullable(),
  parentId: z.string().nullable(),
  createdAt: z.string(),
  /** Only set if the text was changed. */
  updatedAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  resolvedBy: z.string().nullable(),
  /** May the caller change the text? (only the author) */
  canEdit: z.boolean(),
  /** May the caller resolve, reopen and delete? (author or write permission on the note) */
  canResolve: z.boolean(),
});
export type NotebookComment = z.infer<typeof notebookCommentSchema>;
