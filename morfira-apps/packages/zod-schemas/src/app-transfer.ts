import { z } from 'zod';
import {
  collectionLockSchema,
  collectionRetentionSchema,
  collectionSchemaSchema,
  recordFieldSchema,
  uniqueGroupSchema,
} from './record.js';
import { savedQuerySchema } from './saved-query.js';
import { appRoleSchema } from './rbac.js';

/**
 * App export/import bundle (Phase 15). Because every app artifact lives as JSON, an app is a
 * fully serializable bundle: application meta + pages (elements/layouts/ui-rules) + actions +
 * connectors + reports + variables. **No secrets** travel — connectors keep only their
 * `secret_ref` reference (a `db:`-backed secret must be re-created on the target instance).
 * Cross-instance DB ids are replaced by natural keys (page→parentSlug, layout→element index,
 * action→connector name) so import can remap to fresh ids.
 */

const jsonRecord = z.record(z.unknown());

const bundleElementSchema = z.object({
  element_type: z.string(),
  ref_name: z.string().nullable().optional(),
  config: jsonRecord.optional(),
  data_source: jsonRecord.nullable().optional(),
  sort_order: z.number().optional(),
  is_active: z.boolean().optional(),
});

const bundlePageSchema = z.object({
  slug: z.string(),
  parentSlug: z.string().nullable().optional(),
  meta: jsonRecord.optional(),
  sortOrder: z.number().optional(),
  elements: z.array(bundleElementSchema),
  layouts: z.record(jsonRecord).optional(),
  uiRules: z.array(z.object({ rule: jsonRecord, sortOrder: z.number().optional() })).optional(),
});

/** A collection schema in the bundle (`recordSchemas[]`). */
const bundleRecordSchemaSchema = z.object({
  collection: z.string(),
  fields: z.array(recordFieldSchema),
  keyField: z.string().optional(),
  // Meaning of the table (ADR 0245) — travels along like that of the fields.
  description: z.string().max(1000).optional(),
  synonyms: z.array(z.string().max(100)).optional(),
  // Rules of the table: unique combinations (ADR 0302), lock and retention
  // (ADR 0320). If they were missing here, every version rollback would silently drop them.
  uniqueGroups: z.array(uniqueGroupSchema).max(20).optional(),
  lock: collectionLockSchema.optional(),
  retention: collectionRetentionSchema.optional(),
  // Locked together with the parent record (ADR 0501) — otherwise the import would lose the lock on the line items.
  parentLock: collectionSchemaSchema.shape.parentLock,
  // Business rules (ADR 0405/0406/0412) — the same partial schemas as the DDL service. If they were
  // missing here, Zod stripped them on reading: file, package and template import created the
  // tables without rules, `from-bundle` stored the version without them (ADR 0499). Guard:
  // `fachregeln-transfer.test.ts` holds every field of `collectionSchemaSchema` against this one.
  appendOnly: collectionSchemaSchema.shape.appendOnly,
  rules: collectionSchemaSchema.shape.rules,
  transitions: collectionSchemaSchema.shape.transitions,
  groupRules: collectionSchemaSchema.shape.groupRules,
  // Who sees which rows (ADR 0625) — a version rollback must not open what the table protected.
  rowAccess: collectionSchemaSchema.shape.rowAccess,
});

export const appBundleSchema = z.object({
  morfiraExport: z.literal(1),
  exportedAt: z.string().optional(),
  application: z.object({
    slug: z.string(),
    name: z.string(),
    meta: jsonRecord.optional(),
    // Schema of the source app: the import renames queries that name it to the new schema (EL10).
    dbSchema: z.string().optional(),
  }),
  connectors: z
    .array(
      z.object({
        name: z.string(),
        type: z.string(),
        config: jsonRecord,
        secret_ref: z.string().nullable().optional(),
        // Legacy field from pre-G1 bundles; coalesced into secret_ref on import.
        secret_env_key: z.string().nullable().optional(),
      })
    )
    .optional(),
  /**
   * Released stylesheets of the app (ADR 0095). They travel **without** release state: an
   * imported bundle must not recolor a foreign instance unasked. The `compiled` part
   * does not travel either — it is regenerated on import against the slug of the **target instance**.
   */
  stylesheets: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().nullable().optional(),
        source: z.string(),
      })
    )
    .optional(),
  // HTTP connectors (N1/ADR 0039): own namespace next to the SQL `connectors`. `api` data sources
  // reference them via `data_source.httpConnectorId` → on transfer as `_httpConnectorName`.
  // Only the `secret_ref` travels (plain-text secret never), `config` contains baseUrl/headers/auth refs.
  httpConnectors: z
    .array(
      z.object({
        name: z.string(),
        config: jsonRecord,
        secret_ref: z.string().nullable().optional(),
        is_active: z.boolean().optional(),
      })
    )
    .optional(),
  actions: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().nullable().optional(),
        config: jsonRecord,
      })
    )
    .optional(),
  reports: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().nullable().optional(),
        config: jsonRecord,
      })
    )
    .optional(),
  variables: z
    .array(
      z.object({
        key: z.string(),
        value: z.string(),
        description: z.string().nullable().optional(),
        sortOrder: z.number().optional(),
      })
    )
    .optional(),
  // Collection schemas (typed record store) — config, hence portable. Record data itself
  // never travels (app user data); `collection` is a natural key, no ID remap needed.
  recordSchemas: z.array(bundleRecordSchemaSchema).optional(),
  // Stored queries (ADR 0219): views in the app's schema, created after the tables. If the
  // key is missing (older bundles), the existing ones stay on a version rollback.
  savedQueries: z.array(savedQuerySchema).optional(),
  /**
   * Business roles of the app (ADR 0329/0330) — **without members**: who has which role belongs to the
   * instance, not to the app. Pages name them in `meta.roles`; without them a page with a
   * page permission would arrive in the target instance only for managers. Basic roles appear here only if
   * they carry a label or start page. If the key is missing, the business roles stay as they are.
   */
  roles: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
        label: z.string().max(200).nullable().optional(),
        level: appRoleSchema,
        startPage: z.string().max(200).nullable().optional(),
      })
    )
    .max(100)
    .optional(),
  // Parameterized fragments (B8): reusable element groups, referenced by pages via a
  // `fragment` element. Pure data (`config` = { params, elements, layout }).
  fragments: z.array(z.object({ name: z.string(), config: jsonRecord })).optional(),
  /**
   * Stored calculation rules of the app (ADR 0068) that the `js_transform` step calls. Without
   * them an action that uses a function travels into the void: the import created the action, and
   * on the first run the function was missing.
   *
   * **Yes, this is code in a bundle.** It runs in the QuickJS sandbox, and an app import is
   * an admin act anyway, which brings in far more powerful things — actions with `http_request`,
   * SQL queries, connector references. A function that computes in the sandbox is by contrast the
   * tamer cargo; leaving it out here would only have led to incomplete bundles.
   */
  jsFunctions: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        description: z.string().nullable().optional(),
        code: z.string().min(1),
        inputExample: z.unknown().optional(),
        timeoutMs: z.number().int().positive().optional(),
        isActive: z.boolean().optional(),
      })
    )
    .optional(),
  /**
   * **Curated sample data of a template** (ADR 0067) — the one explicit exception to
   * “record data never travels”. The rule above applies unchanged to app **user data**: `exportApp`
   * **never** fills this field, so an export still carries not a single real record
   * out. It is filled by hand only (template seeds), so that an instantiated template
   * does not start as an empty shell — a contact management with zero contacts shows neither table
   * nor filter nor form in action.
   */
  sampleRecords: z
    .array(
      z.object({
        collection: z.string().min(1),
        /** Field that supplies the `record_key`. If missing, the import assigns running keys. */
        keyField: z.string().optional(),
        rows: z.array(jsonRecord).max(500),
      })
    )
    .optional(),
  pages: z.array(bundlePageSchema),
});

export type AppBundle = z.infer<typeof appBundleSchema>;

/** The key of a language, as in an `$i18n` node: `de`, `en`, `pt-BR`. */
const localeKeySchema = z.string().min(2).max(35);

/** A text of the data model in a template: a string or an `$i18n` node with the same limits per language. */
const inSprachen = (text: z.ZodString) => z.union([text, z.object({ $i18n: z.record(text) })]);

/**
 * **The bundle of a template** (Mehrsprachigkeit AP5d, ADR 0026) — an app bundle whose data model may
 * name its texts in several languages: table and field descriptions, field labels, units and the
 * meanings of values as `$i18n` nodes (sample rows are free JSON anyway). The pages carry `$i18n`
 * in any bundle. The data model becomes the app's own content: on instantiation
 * `localizeTemplateData` (`@morfira/builder-shared`) flattens it, and the sample rows, to the language
 * of the person who creates the app, and the result is an `appBundleSchema` bundle again. A plain app
 * bundle stays strict — an import or a version rollback never stores an `$i18n` label in a table.
 *
 * What the app compares, stores and says — select values, messages of actions, words in a query — stands
 * in the bundle in one language (`translations.from`); `translations.to` carries it in others, one table
 * per language: string of the bundle → what stands in its place (ADR 0640). The same function applies it.
 */
const templateFieldSchema = recordFieldSchema.extend({
  label: inSprachen(z.string().max(200)).optional(),
  description: inSprachen(z.string().min(1).max(1000)).optional(),
  unit: inSprachen(z.string().min(1).max(50)).optional(),
  valueMeanings: z
    .record(z.string().min(1).max(100), inSprachen(z.string().min(1).max(300)))
    .optional(),
});
/** The bundle of a template as it is read (gallery, share file, instantiation). */
export const templateBundleSchema = appBundleSchema.extend({
  recordSchemas: z
    .array(
      bundleRecordSchemaSchema.extend({
        fields: z.array(templateFieldSchema),
        description: inSprachen(z.string().max(1000)).optional(),
      })
    )
    .optional(),
  translations: z
    .object({ from: localeKeySchema, to: z.record(localeKeySchema, z.record(z.string())) })
    .optional(),
});

export type TemplateBundle = z.infer<typeof templateBundleSchema>;
export type BundlePage = z.infer<typeof bundlePageSchema>;
export type BundleElement = z.infer<typeof bundleElementSchema>;

/**
 * App-wide versioning (mig. 057): the admin saves the current app state as a named
 * version with a short text (`title`) and a detailed description (`description`).
 */
export const createAppVersionSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
});
export type CreateAppVersionInput = z.infer<typeof createAppVersionSchema>;

/** Restore an app to a saved version; optional `keepTitle` snapshots the current state first. */
export const restoreAppVersionSchema = z.object({
  keepTitle: z.string().max(200).optional(),
  /** Confirms that the rollback costs values (field removed, type unsuitable — ADR 0212). */
  confirmLoss: z.boolean().optional(),
});
export type RestoreAppVersionInput = z.infer<typeof restoreAppVersionSchema>;

/** Template library (R9): save an app as a reusable, categorized template (its export bundle). */
export const createTemplateSchema = z.object({
  appId: z.number().int().positive(),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  category: z.string().min(1).max(100).default('general'),
});
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
