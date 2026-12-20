import { z } from 'zod';

/**
 * The notebook element (ADR 0380). Every request names its
 * element — the server reads its area and checks whether it sits on a visible page.
 */
const elementRef = {
  pageId: z.number().int().positive(),
  elementId: z.number().int(),
  /** Record at the work location (ADR 0384) — the table determines the element, not the request. */
  recordKey: z.string().trim().min(1).max(200).optional(),
};

/** Folder path as in Core: “Kunden/Meier” (customers/Meier), empty = top level of the area. */
const folder = z.string().trim().max(512);

export const notebookCreateSchema = z.object({
  ...elementRef,
  title: z.string().trim().min(1).max(255),
  folder: folder.optional(),
  visibility: z.enum(['shared', 'private']).optional(),
});
export type NotebookCreateInput = z.infer<typeof notebookCreateSchema>;

/** Save, rename, move, share — in each case only what is sent along. */
export const notebookUpdateSchema = z
  .object({
    ...elementRef,
    bodyMd: z.string().max(2_000_000).optional(),
    baseVersion: z.number().int().nonnegative().optional(),
    title: z.string().trim().min(1).max(255).optional(),
    folder: folder.optional(),
    visibility: z.enum(['shared', 'private']).optional(),
    /**
     * Text from the writing aid was taken over into what is saved here (ADR 0619). Only `true`
     * has an effect, and it is no change of its own — it travels with a save.
     */
    aiAssisted: z.boolean().optional(),
  })
  .refine(
    (b) =>
      b.bodyMd !== undefined ||
      b.title !== undefined ||
      b.folder !== undefined ||
      b.visibility !== undefined,
    { message: 'Nothing to change' }
  );
export type NotebookUpdateInput = z.infer<typeof notebookUpdateSchema>;

/** Link a mentioned or related note (Core `POST /notes/{id}/links`). */
export const notebookLinkSchema = z.object({
  ...elementRef,
  title: z.string().trim().min(1).max(500),
  mode: z.enum(['mention', 'see_also']),
});
export type NotebookLinkInput = z.infer<typeof notebookLinkSchema>;

/** Only the element — for calls without a body (delete, restore version). */
export const notebookElementSchema = z.object(elementRef);
export type NotebookElementInput = z.infer<typeof notebookElementSchema>;

/** Presence on a page (ADR 0520) — whether the person is currently writing there. */
export const notebookPresenceSchema = z.object({ ...elementRef, editing: z.boolean() });
export type NotebookPresenceInput = z.infer<typeof notebookPresenceSchema>;

/** A section (Core ADR-067) — path relative to the notebook's area. */
export const notebookFolderSchema = z.object({ ...elementRef, path: folder.min(1) });
export type NotebookFolderInput = z.infer<typeof notebookFolderSchema>;

export const notebookFolderRenameSchema = z.object({
  ...elementRef,
  from: folder.min(1),
  to: folder.min(1),
});
export type NotebookFolderRenameInput = z.infer<typeof notebookFolderRenameSchema>;

export const notebookFolderOrderSchema = z.object({
  ...elementRef,
  paths: z.array(folder.min(1)).max(500),
});
export type NotebookFolderOrderInput = z.infer<typeof notebookFolderOrderSchema>;

/**
 * Colors of a section (ADR 0529) — keys of a curated palette, no free values:
 * the UI derives light and dark from its own tones. Core only checks the shape
 * (Core ADR-091); which keys exist is defined here.
 */
export const NOTEBOOK_SECTION_COLORS = [
  'rot',
  'orange',
  'gelb',
  'gruen',
  'tuerkis',
  'blau',
  'violett',
  'pink',
  'grau',
] as const;
export type NotebookSectionColor = (typeof NOTEBOOK_SECTION_COLORS)[number];

const ICON_AUS_SET = /^[a-z0-9-]{1,40}:[A-Za-z0-9_-]{1,59}$/;
// One emoji or character: short, no whitespace, no control or direction characters (they could flip the
// name next to the icon), no ASCII letters/digits — like Core `clean_icon`.
const ICON_ZEICHEN = /^[^\s\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069A-Za-z0-9]{1,16}$/u;

/**
 * An icon in the notebook (ADR 0529): `<set>:<name>` from the icon registry (ADR 0006) or an
 * emoji. Applies to sections (Core ADR-091) and pages (property `icon:` in the note header) —
 * the same rule as in Core, so that both sides accept the same thing.
 */
export function isNotebookIcon(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 100 &&
    (ICON_AUS_SET.test(value) || ICON_ZEICHEN.test(value))
  );
}

/** Set color and icon of a section; `null` deletes. */
export const notebookFolderStyleSchema = z.object({
  ...elementRef,
  path: folder.min(1),
  color: z.enum(NOTEBOOK_SECTION_COLORS).nullable(),
  icon: z.string().refine(isNotebookIcon, { message: 'Kein gültiges Icon' }).nullable(),
});
export type NotebookFolderStyleInput = z.infer<typeof notebookFolderStyleSchema>;

/** Deepest indentation of a subpage — like Core `note_structure.MAX_INDENT` (Core ADR-089). */
export const NOTEBOOK_MAX_INDENT = 3;

/** At most this many pages move as one block — like Core `BLOCK_MAX`. */
export const NOTEBOOK_BLOCK_MAX = 50;

const orderItems = z
  .array(
    z.object({
      id: z.string().uuid(),
      indent: z.number().int().min(0).max(NOTEBOOK_MAX_INDENT).optional(),
    })
  )
  .max(500);

/** Order and indentation of the pages of a section (empty = top level of the area). */
export const notebookOrderSchema = z.object({
  ...elementRef,
  folder: folder.optional(),
  items: orderItems,
});
export type NotebookOrderInput = z.infer<typeof notebookOrderSchema>;

/**
 * Move a page including its subpages into a section and place them there (ADR 0524, Core
 * ADR-089): `ids` move, `items` is the whole order of the target including them.
 */
export const notebookBlockMoveSchema = z.object({
  ...elementRef,
  folder,
  ids: z.array(z.string().uuid()).min(1).max(NOTEBOOK_BLOCK_MAX),
  items: orderItems,
});
export type NotebookBlockMoveInput = z.infer<typeof notebookBlockMoveSchema>;

/** Check off a task (Core ADR-068) — line and text, as the overview showed it. */
export const notebookTaskToggleSchema = z.object({
  ...elementRef,
  line: z.number().int().min(0),
  text: z.string().trim().min(1).max(4000),
  done: z.boolean(),
});
export type NotebookTaskToggleInput = z.infer<typeof notebookTaskToggleSchema>;

export const notebookFromTemplateSchema = z.object({
  ...elementRef,
  template: z.string().trim().min(1).max(255),
  title: z.string().trim().min(1).max(255),
  folder: folder.optional(),
  visibility: z.enum(['shared', 'private']).optional(),
});
export type NotebookFromTemplateInput = z.infer<typeof notebookFromTemplateSchema>;

/** Responsibility and review deadline (Core ADR-061) — empty means: the folder's default. */
export const notebookStewardshipSchema = z.object({
  ...elementRef,
  stewardUser: z.string().trim().max(190).optional(),
  stewardGroup: z.string().trim().max(190).optional(),
  reviewIntervalDays: z.number().int().min(1).max(3650).nullable().optional(),
});
export type NotebookStewardshipInput = z.infer<typeof notebookStewardshipSchema>;

/** A change proposal (Core ADR-057) — the complete proposed text. */
export const notebookProposalSchema = z.object({
  ...elementRef,
  bodyMd: z.string().max(2_000_000),
  reason: z.string().trim().min(1).max(4000),
  baseVersion: z.number().int().nonnegative().optional(),
});
export type NotebookProposalInput = z.infer<typeof notebookProposalSchema>;

/**
 * An import (Core ADR-077, Apps ADR 0503): a vault as ZIP. `name` is the name of the vault
 * (usually the file name), `folder` the target folder relative to the area — if omitted
 * `Import/<name>`, so that the vault does not mix with the existing data.
 */
export const notebookImportCreateSchema = z.object({
  ...elementRef,
  name: z.string().trim().min(1).max(200),
  folder: folder.optional(),
  visibility: z.enum(['shared', 'private']).optional(),
  /** Where the export comes from (Core ADR-082); if omitted, Core recognizes it from the content. */
  profile: z.enum(['auto', 'obsidian', 'notion', 'logseq', 'joplin', 'evernote']).optional(),
});
export type NotebookImportCreateInput = z.infer<typeof notebookImportCreateSchema>;

/** Tag management (Core ADR-078, ADR 0504): rename or merge, remove. */
const schlagwort = z.string().trim().min(1).max(255);
export const notebookTagRenameSchema = z.object({
  ...elementRef,
  old: schlagwort,
  new: schlagwort,
});
export type NotebookTagRenameInput = z.infer<typeof notebookTagRenameSchema>;
export const notebookTagRemoveSchema = z.object({ ...elementRef, tag: schlagwort });
export type NotebookTagRemoveInput = z.infer<typeof notebookTagRemoveSchema>;

/** The same change on several pages (Core ADR-078, ADR 0504) — at most 50 per call. */
export const notebookBulkSchema = z
  .object({
    ...elementRef,
    ids: z
      .array(z.string().regex(/^[0-9a-f-]{36}$/i))
      .min(1)
      .max(50),
    action: z.enum(['move', 'delete', 'tag_add', 'tag_remove', 'steward']),
    folder: folder.optional(),
    tag: schlagwort.optional(),
    stewardUser: z.string().trim().max(190).optional(),
    stewardGroup: z.string().trim().max(190).optional(),
  })
  .refine((b) => b.action !== 'move' || b.folder !== undefined, {
    message: 'Moving needs a folder',
    path: ['folder'],
  })
  .refine((b) => !['tag_add', 'tag_remove'].includes(b.action) || b.tag !== undefined, {
    message: 'This action needs a tag',
    path: ['tag'],
  });
export type NotebookBulkInput = z.infer<typeof notebookBulkSchema>;

/** Merge another page into this one (Core ADR-079, ADR 0505); it goes to the trash. */
export const notebookMergeSchema = z.object({
  ...elementRef,
  sourceId: z.string().regex(/^[0-9a-f-]{36}$/i),
  targetVersion: z.number().int().nonnegative().optional(),
  sourceVersion: z.number().int().nonnegative().optional(),
});
export type NotebookMergeInput = z.infer<typeof notebookMergeSchema>;

/** Extract a section as its own page (Core ADR-079, ADR 0505). */
export const notebookExtractSchema = z.object({
  ...elementRef,
  heading: z.string().trim().min(1).max(255),
  occurrence: z.number().int().min(0).max(1000).optional(),
  title: z.string().trim().min(1).max(255).optional(),
  version: z.number().int().nonnegative().optional(),
});
export type NotebookExtractInput = z.infer<typeof notebookExtractSchema>;

/**
 * Move a page to another area (collection) (Core ADR-080, ADR 0506). Only areas from the
 * app variable `WISSEN_ZIELBEREICHE` are allowed. `folder` is the folder in the
 * target area (omitted = the same path), `preview` only says what would point to nothing afterward.
 */
export const notebookMoveCollectionSchema = z.object({
  ...elementRef,
  collection: z.string().trim().min(1).max(100),
  folder: folder.optional(),
  version: z.number().int().nonnegative().optional(),
  preview: z.boolean().optional(),
});
export type NotebookMoveCollectionInput = z.infer<typeof notebookMoveCollectionSchema>;

/** Have a section sorted (Core ADR-081, ADR 0507) — `folder` relative to the area. */
export const notebookStructureSchema = z.object({ ...elementRef, folder: folder.optional() });
export type NotebookStructureInput = z.infer<typeof notebookStructureSchema>;
