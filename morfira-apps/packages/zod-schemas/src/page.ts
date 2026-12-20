import { z } from 'zod';
import { localizableString } from './element-configs.js';

/** A list of role names in the page meta (`roles`, `writeRoles`). */
const fachrollenListe = (feld: string) =>
  z
    .array(
      z
        .string()
        .regex(
          /^[a-z][a-z0-9_-]{0,63}$/,
          `${feld}: Namen von Fachrollen (Kleinbuchstaben, Ziffern, _ und -)`
        )
    )
    .max(50)
    .optional();

/**
 * The page title: a non-empty string or an `$i18n` node (ADR 0026) with at least one non-empty
 * language — a title that is empty in every language is no title.
 */
export const pageTitleSchema = z.union([
  z.string().min(1),
  z
    .object({ $i18n: z.record(z.string()) })
    .refine((node) => Object.values(node.$i18n).some((text) => text.length > 0), {
      message: 'title: at least one language needs a text',
    }),
]);

/** Page help per language — each text keeps the limit of the plain string. */
export const pageHelpSchema = z.union([
  z.string().max(20_000),
  z.object({ $i18n: z.record(z.string().max(20_000)) }),
]);

export const pagemetaSchema = z.object({
  title: pageTitleSchema,
  description: localizableString.optional(),
  icon: z.string().optional(),
  pageType: z.enum(['standard', 'dashboard', 'form', 'report']),
  heading: localizableString.optional(),
  headingVisible: z.boolean().optional(),
  /**
   * Whether the page appears in the app navigation menu. Missing/`true` = visible (backward compatible);
   * `false` = hidden — the page is then reachable only via linking (e.g. table `navigate` action,
   * deep link), not via the menu.
   */
  showInMenu: z.boolean().optional(),
  /**
   * Help **for the end user** of this page (Markdown). Until then there was help only for the
   * builders (`help_doc` per building block, ADR 0060) — whoever *used* a finished app got nothing.
   * The builder describes here what the page does and how to operate it; the runtime
   * offers it in the help menu of the header as soon as it is set (ADR 0364). Goes through `localizeDeep` like any
   * other meta field, so it can be an `$i18n` object.
   */
  help: pageHelpSchema.optional(),
  /**
   * Collapse behavior in the navigation menu — applies only if the page has **subpages**.
   *
   * `none` (missing/default) = the previous behavior: subpages are permanently shown indented
   * below it. `collapsed`/`expanded` make the entry collapsible and determine the state on the
   * first opening of the app; afterwards the browser remembers per user what was open last.
   */
  collapseMode: z.enum(['none', 'collapsed', 'expanded']).optional(),
  requiredParams: z.array(z.string()).optional(),
  /**
   * **Page permission** (ADR 0330): the roles of the app that see this page. If the field is missing or
   * the list is empty, the parent page applies; if it has none either, every app member sees the page
   * (E5a). App managers and global admins see every page. Whoever may not see the page gets
   * it neither in the menu nor on direct access (404), nor via its element routes (403).
   */
  roles: fachrollenListe('roles'),
  /**
   * **Write permission** (ADR 0335): the roles that write via this page. If the field is missing or
   * the list is empty, the parent page applies; if it has none either, whoever sees the page writes. Whoever
   * sees it without having one of these roles only reads: input form, actions and workflow start
   * bypass the page, and the page load delivers its elements in the read configuration.
   */
  writeRoles: fachrollenListe('writeRoles'),
  publicAccess: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
});

export type PageMeta = z.infer<typeof pagemetaSchema>;

const layoutItemSchema = z.object({
  elementId: z.number().int().positive(),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  minW: z.number().int().positive().optional(),
  minH: z.number().int().positive().optional(),
  maxW: z.number().int().positive().optional(),
  maxH: z.number().int().positive().optional(),
  static: z.boolean().optional(),
  /** Extend to the right edge (ADR 0187). */
  fillX: z.boolean().optional(),
  /** Fill the available space downward; `true` = share 1, a number weights it (ADR 0187). */
  fillY: z.union([z.boolean(), z.number().int().positive().max(12)]).optional(),
  /** Height by content on scrolling pages (EL7). */
  fitContent: z.boolean().optional(),
});

const layoutZoneSchema = z.object({
  id: z.string(),
  label: z.string(),
  itemIds: z.array(z.number().int()),
  mode: z.enum(['tabs', 'accordion', 'stacked']),
});

export const pageLayoutSchema = z.object({
  version: z.literal(3),
  gridCols: z.number().int().min(1).max(24).default(12),
  rowHeight: z.number().int().positive().default(60),
  gap: z.number().int().nonnegative().default(8),
  items: z.array(layoutItemSchema),
  zones: z.array(layoutZoneSchema).optional(),
  /** `viewport` = work surface: the page does not scroll, filling elements shrink (ADR 0187). */
  fit: z.enum(['scroll', 'viewport']).optional(),
});

export type PageLayout = z.infer<typeof pageLayoutSchema>;
