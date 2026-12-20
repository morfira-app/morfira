import { z } from 'zod';

/**
 * Saved view (B2): a named snapshot of the page-param state (filter/
 * sort) that an end user can save and reload — at its core a named, shareable
 * filter link. App-scoped and grouped under a `viewKey` (configured by the saved-views element),
 * so that different use cases have their own views. `isShared` makes it visible to all
 * app users (otherwise only to the creator).
 *
 * **Since ADR 0080 a view also carries the column layout**: if `pageId` is sent along, the server
 * takes the element layouts of that page (sort, columns, filters) along as a copy. Without
 * it, it stays the plain param snapshot — the previous case, unchanged.
 */
export const createSavedViewSchema = z.object({
  viewKey: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  params: z.record(z.string(), z.unknown()).default({}),
  isShared: z.boolean().optional(),
  /** Page whose element layouts should go into the view as well. */
  pageId: z.number().int().positive().optional(),
});
export type CreateSavedViewInput = z.infer<typeof createSavedViewSchema>;
