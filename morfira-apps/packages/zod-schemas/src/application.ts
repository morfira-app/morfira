import { z } from 'zod';

// App slug: lowercase letters, digits and dashes — same convention as page slugs.
const appSlugSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9-]+$/, 'slug must contain only lowercase letters, digits and dashes');

/**
 * Short names that the platform itself occupies as the first path level (ADR 0193). An app with one of them
 * would never be reachable under `/<short name>` — the fixed path wins in the router. Guard:
 * `reserved-app-slugs.test.ts` compares the list with the fixed paths in `router.tsx`.
 */
export const RESERVED_APP_SLUGS: ReadonlySet<string> = new Set([
  'admin',
  'admin-global',
  // The agent workplace (ADR 0510) — an app of this name would never be reachable under /agenten.
  'agenten',
  'apps',
  'aufsicht',
  // The former address of the Core administration redirects into the Administration (ADR 0452) — an app
  // of this name would never be reachable. The built-in part itself keeps the short name (reconciliation).
  'core-console',
  'geraet',
  // “Dieses Gerät einrichten” (set up this device) (ADR 0585) — public, before any login.
  'geraet-einrichten',
  'help',
  // The “Heute” (Today) page (ADR 0548) — an app of this name would never be reachable under /heute.
  'heute',
  'login',
  'oauth',
  'public',
  'setup',
  'teilen',
  'templates',
]);

/** A short name that a **new** app may carry — format plus reservation. */
export const newAppSlugSchema = appSlugSchema.refine((s) => !RESERVED_APP_SLUGS.has(s), {
  message: 'slug is reserved by the platform',
});

/**
 * Database schema of an app (ADR 0210). In future the tables of the app
 * live here; it can be renamed only via `renameApplicationSchema` (ADR 0269), which carries everything along. Postgres allows 63 bytes — 48 leave room
 * for role names like `<schema>__lesen`. Lowercase letters, digits, `_`, starting with
 * a letter: this way hand-written SQL needs no quotation marks.
 */
export const APP_DB_SCHEMA_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

/** Schemas of the platform itself — an app may not carry any of them. */
export const RESERVED_DB_SCHEMAS: ReadonlySet<string> = new Set([
  'app',
  'core',
  'public',
  'information_schema',
]);

export const appDbSchemaNameSchema = z
  .string()
  .regex(
    APP_DB_SCHEMA_PATTERN,
    'database schema: lowercase letters, digits and _, starting with a letter, at most 48 characters'
  )
  .refine((s) => !RESERVED_DB_SCHEMAS.has(s) && !s.startsWith('pg_'), {
    message: 'database schema is reserved by the platform',
  });

/**
 * Grant (ADR 0217): the app may read or write the schema of **another** app. Without a
 * grant, an app's authored SQL sees only its own schema (roles per app, ADR 0216).
 */
export const schemaGrantInputSchema = z.object({
  zielSchema: appDbSchemaNameSchema,
  recht: z.enum(['lesen', 'schreiben']),
});
export type SchemaGrantInput = z.infer<typeof schemaGrantInputSchema>;

/**
 * Grant of a **global** connector to an app (ADR 0222) — without it the app does not use it.
 * `art` distinguishes the two tables (database / HTTP); the identifier is that of the connector.
 */
export const connectorGrantInputSchema = z.object({
  art: z.enum(['db', 'http']),
  connectorId: z.number().int().positive(),
});
export type ConnectorGrantInput = z.infer<typeof connectorGrantInputSchema>;

/**
 * Grant of a **global** AI connection to an app (ADR 0223) — the instance's default AI
 * needs none. `model` missing or `null` ⇒ all models of the connection; otherwise exactly this
 * model (name without connection prefix, as in the model identifier after `@<slug>/`).
 */
export const llmGrantInputSchema = z.object({
  connectionSlug: z.string().min(1).max(60),
  model: z.string().trim().min(1).max(300).nullable().optional(),
});
export type LlmGrantInput = z.infer<typeof llmGrantInputSchema>;

/**
 * Suggests a schema name from the short name: `-` → `_`, a leading digit gets `a_`, shortened to
 * 48 characters (`pg_…` also gets `a_`), reserved names get `_app`. Uniqueness against existing schemas is checked
 * only by the server (`uniqueDbSchemaName`) — the knowledge about them is missing here.
 */
export function deriveDbSchemaName(slug: string): string {
  let name = slug
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!name) name = 'app_daten';
  if (!/^[a-z]/.test(name) || name.startsWith('pg_')) name = `a_${name}`;
  name = name.slice(0, 48).replace(/_+$/, '');
  if (RESERVED_DB_SCHEMAS.has(name)) name = `${name}_app`;
  return name;
}

// Per-app theming (G5): deliberately small token set — the AppShell turns it into
// CSS custom properties on the scope wrapper, elements get no free CSS.
/**
 * The appearance of one level (ADR 0007, extended by ADR 0091). The same schema applies to
 * the app (`application.meta.theme`) **and** to the instance default (`instance_setting` key
 * `ui.appearance`) — one form, one check, one cascade.
 */
const HEX_FARBE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const appThemeSchema = z.object({
  /** Accent color (hex) → `--app-accent` on the shell wrapper. */
  accent: z
    .string()
    .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'accent must be a hex color')
    .optional(),
  /**
   * Accent color in dark mode (ADR 0093). If not given, `accent` applies in both schemes — which
   * can yield too little contrast for strong brand colors on the dark surface.
   */
  accentDark: z
    .string()
    .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'accentDark must be a hex color')
    .optional(),
  /** Logo URL (http(s) or data:image) — in the shell header next to the app name (left). */
  logoUrl: z.string().max(2000).optional(),
  /**
   * App image (http(s) or data:image) — **centered** in the shell header. Higher length limit than
   * `logoUrl`, because here an uploaded image may also be stored as a `data:image` URL.
   */
  headerImageUrl: z.string().max(700000).optional(),
  /**
   * Preferred color scheme of the app (default suggestion). Applies only as long as the user has not
   * yet operated the global dark mode toggle themselves — after that the user's choice wins.
   * `system` explicitly means “no preference” — the operator leaves it to the device.
   */
  colorScheme: z.enum(['light', 'dark', 'system']).optional(),
  /**
   * Curated preset as a starting point (ADR 0091). It *pre-fills*, it does not lock: every
   * individually set value wins over it. Unknown keys are not an error — they are ignored
   * on resolving, so that an older bundle does not fail on import.
   */
  preset: z.string().max(64).optional(),
  /**
   * The neutral series from which surfaces, text and borders arise (ADR 0091). Not a free value:
   * ten tokens are derived from it, and guessed grays do not fit dark mode.
   */
  neutral: z.enum(['slate', 'gray', 'zinc', 'stone']).optional(),
  /**
   * Base density of the UI (ADR 0092). Today the table reads it; it is deliberately
   * **not** table-specific, so that further dense building blocks can inherit the same value later.
   */
  density: z.enum(['compact', 'normal', 'comfortable']).optional(),
  /**
   * Table style (ADR 0092). Its own set, because row line, zebra
   * and hover can **not** be mapped onto the canonical token set — measured in spike V5.
   * What is stated here applies to **all** tables of the level; a single element can deviate.
   */
  table: z
    .object({
      /** Row height; if not given, it inherits `density`. */
      density: z.enum(['compact', 'normal', 'comfortable']).optional(),
      zebra: z.enum(['off', 'rows']).optional(),
      /** Dividing lines: none, horizontal only (default) or also vertical. */
      grid: z.enum(['none', 'horizontal', 'both']).optional(),
      header: z.enum(['plain', 'filled', 'strong']).optional(),
      rowHover: z.enum(['off', 'subtle', 'clear']).optional(),
      /**
       * Digit width. `tabular` aligns numbers one under the other — in data-dense lists the
       * greatest readability gain per unit of effort.
       */
      numberFont: z.enum(['proportional', 'tabular']).optional(),
    })
    .optional(),
  /**
   * Font family → `--app-font` on the shell wrapper. Deliberately narrowly validated (only font names,
   * commas, quotation marks, hyphens, spaces) — no free CSS from data.
   */
  fontFamily: z
    .string()
    .max(200)
    .regex(/^[a-zA-Z0-9 ,'"-]+$/, 'fontFamily contains invalid characters')
    .optional(),
  /**
   * Look generation of the app (ADR 0474): all presets hang on it that would change the appearance of existing
   * pages. **If missing, 1 applies** — the look with which the app was built; without a
   * choice, not a pixel changes in an existing app.
   * Newly created apps get the highest generation (`createApplication`), imports carry what
   * their bundle says. No upper limit here: a bundle of a newer version may carry a higher
   * number — at most the highest known one is rendered (`optikGeneration`).
   */
  generation: z.number().int().min(1).optional(),
  /**
   * Style of the app (ADR 0488): a dial with two ready-made
   * settings — `sachlich` (default) and `weich`. **If missing, `sachlich` applies.** Takes effect only from
   * look generation 2; in generation 1 it changes nothing. It is read only via `appStil()`
   * (`@morfira/builder-shared`).
   */
  stil: z.enum(['sachlich', 'weich']).optional(),
});

export type AppTheme = z.infer<typeof appThemeSchema>;

/**
 * Descriptive name for the same form when it occurs as an instance default — **without** the
 * look generation and the style: both belong to the individual app and are not inherited (ADR 0474,
 * ADR 0488). An instance default “generation 2” or “weich” would have switched existing apps
 * without their choice.
 */
export const appearanceSchema = appThemeSchema.omit({ generation: true, stil: true }).extend({
  /**
   * Menu column, app bar and header (ADR 0539). **Only** on the instance:
   * the shell belongs to the installation, not to the open app (E2) — the app schema does not know the field.
   * If missing, the default for new installations applies (tinted in Morfira's colors, E4);
   * existing instances carry `{ stil: 'klassisch' }` explicitly since migration 301.
   */
  shell: z
    .object({
      stil: z.enum(['klassisch', 'hell', 'getoent', 'verlauf']).optional(),
      /** Texture in the menu column (ADR 0541); none if not given. */
      textur: z.enum(['keine', 'koernung', 'punkte', 'linien']).optional(),
      /** Color setting: a preset (`morfira` or a key from `APPEARANCE_PRESETS`) and/or free colors (E5). */
      farben: z
        .object({
          preset: z.string().max(64).optional(),
          akzent: z.string().regex(HEX_FARBE, 'akzent must be a hex color').optional(),
          akzentDunkel: z.string().regex(HEX_FARBE, 'akzentDunkel must be a hex color').optional(),
          /** Own border color (tinted/gradient); if not given, derived from the accent. */
          rahmen: z.string().regex(HEX_FARBE, 'rahmen must be a hex color').optional(),
        })
        .optional(),
    })
    .optional(),
});
export type ShellSetting = NonNullable<z.infer<typeof appearanceSchema>['shell']>;
export type Appearance = z.infer<typeof appearanceSchema>;

export const appMetaSchema = z.object({
  icon: z.string().optional(),
  color: z.string().optional(),
  description: z.string().optional(),
  theme: appThemeSchema.optional(),
  /**
   * Slug of the page the app opens with (ADR 0190). If missing, it opens with the first page of the
   * menu. A page that is not in the menu may be the start page.
   */
  startPage: appSlugSchema.optional(),
  /**
   * The people of the app (ADR 0393): which table keeps them and in which field the login is.
   * From this `${user.RECORD}` arises — the record of the logged-in person, “me” in every preset
   * and every filter.
   */
  persons: z
    .object({ collection: z.string().min(1).max(63), loginField: z.string().min(1).max(63) })
    .optional(),
});

export type AppMeta = z.infer<typeof appMetaSchema>;

export const createApplicationSchema = z.object({
  slug: newAppSlugSchema,
  name: z.string().min(1).max(200),
  /** Database schema (ADR 0210); if not given, derived from the short name. Renaming: ADR 0269. */
  dbSchema: appDbSchemaNameSchema.optional(),
  meta: appMetaSchema.optional(),
  /** Opt-in: read-only anonymous access via the public router (C1). Default false. */
  isPublic: z.boolean().optional(),
});

export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;

// All fields optional — partial update of an existing app.
export const updateApplicationSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    meta: appMetaSchema.optional(),
    isActive: z.boolean().optional(),
    isPublic: z.boolean().optional(),
    /**
     * The assistant asks before EVERY action in this app (ADR 0615) — also the build assistant and
     * foreign agents. Only tightens: what needs confirmation anyway keeps needing it.
     */
    assistantAlwaysConfirm: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.meta !== undefined ||
      v.isActive !== undefined ||
      v.isPublic !== undefined ||
      v.assistantAlwaysConfirm !== undefined,
    {
      message:
        'at least one of name, meta, isActive, isPublic or assistantAlwaysConfirm is required',
    }
  );

export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;

/**
 * Rename an app (ADR 0269): new URL short name and/or new database schema. Renaming
 * carries configuration, SQL, roles and stylesheets along; `dryRun` delivers only the plan.
 */
export const renameApplicationSchema = z
  .object({
    slug: newAppSlugSchema.optional(),
    dbSchema: appDbSchemaNameSchema.optional(),
    dryRun: z.boolean().optional(),
  })
  .refine((v) => v.slug !== undefined || v.dbSchema !== undefined, {
    message: 'at least one of slug or dbSchema is required',
  });

export type RenameApplicationInput = z.infer<typeof renameApplicationSchema>;
