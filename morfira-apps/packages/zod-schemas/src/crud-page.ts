import { z } from 'zod';

/**
 * Shapes of the generated list page (ADR 0261) — one truth for generator, admin route,
 * agent tool and dialog.
 *
 * - `list` — everything in the list: new row as a draft row, editing in the cell, deleting.
 * - `dialog` — like `list`, “New” opens a window.
 * - `master-detail` — list to select from, next to it a form for creating and editing.
 */
export const CRUD_FORMS = ['list', 'dialog', 'master-detail'] as const;
export const crudFormSchema = z.enum(CRUD_FORMS);
export type CrudForm = z.infer<typeof crudFormSchema>;

/** Permitted form of a page address: lowercase letters, digits, single hyphens. */
export const CRUD_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Request “generate page from the table” — everything optional, the server supplies the defaults. */
export const crudPageRequestSchema = z
  .object({
    form: crudFormSchema.optional(),
    title: z.string().trim().min(1).max(200).optional(),
    slug: z.string().max(200).regex(CRUD_SLUG_PATTERN).optional(),
    showInMenu: z.boolean().optional(),
  })
  .strict();

export type CrudPageRequest = z.infer<typeof crudPageRequestSchema>;

/**
 * Request “create the agent cockpit page” (ADR 0594) — everything optional, the server supplies
 * the defaults. The page is built from ordinary elements and data sources; afterwards it belongs
 * to the app like any page the builder made.
 */
export const cockpitPageRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    slug: z.string().max(200).regex(CRUD_SLUG_PATTERN).optional(),
    showInMenu: z.boolean().optional(),
  })
  .strict();

export type CockpitPageRequest = z.infer<typeof cockpitPageRequestSchema>;
