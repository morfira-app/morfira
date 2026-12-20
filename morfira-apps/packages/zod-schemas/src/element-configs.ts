import { z } from 'zod';
import { sqlQueryModelSchema } from './sql-query.js';

/**
 * A localizable text value: either a plain string or an `$i18n` node
 * (`{ "$i18n": { "de": "…", "en": "…" } }`). The editor writes the `$i18n`
 * form for fields flagged `localizable` in the config_schema; the backend
 * flattens it to the active locale before the value reaches the viewer.
 */
export const localizableString = z.union([z.string(), z.object({ $i18n: z.record(z.string()) })]);

const elementStyleSchema = z.object({
  width: z.string().optional(),
  height: z.string().optional(),
  maxWidth: z.string().optional(),
  maxHeight: z.string().optional(),
  padding: z.string().optional(),
  margin: z.string().optional(),
  background: z.string().optional(),
  borderRadius: z.string().optional(),
  fontSize: z.string().optional(),
  color: z.string().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  customCss: z.string().max(5000).optional(),
});

const baseElementConfigSchema = z.object({
  title: localizableString.optional(),
  description: localizableString.optional(),
  style: elementStyleSchema.optional(),
});

// --- Table ---

const formatterDefSchema = z.object({
  type: z.enum([
    'money',
    'datetime',
    // O9: formats that turn a database value into a statement — relative time instead of ISO,
    // duration in its order of magnitude instead of milliseconds, shortened identifier instead of full UUID.
    'number',
    'percent',
    'bytes',
    'duration',
    'relativeTime',
    'shortId',
    'tickCross',
    'traffic',
    'progress',
    'link',
    'image',
    'color',
    'badge',
    // Mark search terms in the value (`termsField`, ADR 0197).
    'highlight',
    'sparkline',
    'html',
    'custom',
  ]),
  // Optional as in the renderer (`FormatterDef.params?`): `{ type: 'number' }` without parameters formats
  // by default — the order suggestion in the village shop uses exactly this (ADR 0401).
  params: z.record(z.unknown()).optional(),
});

const columnDefSchema = z.object({
  field: z.string(),
  title: z.string(),
  width: z.number().int().positive().optional(),
  minWidth: z.number().int().positive().optional(),
  visible: z.boolean().optional(),
  headerFilter: z.union([z.boolean(), z.enum(['input', 'select', 'number'])]).optional(),
  formatter: formatterDefSchema.optional(),
  sorter: z.string().optional(),
  frozen: z.boolean().optional(),
  cssClass: z.string().optional(),
});

export const tableConfigSchema = baseElementConfigSchema.extend({
  /** Heading in the element (O12) — saves a `markdown` element next to it. */
  title: z.string().optional(),
  columns: z.array(columnDefSchema),
  options: z
    .object({
      pagination: z.boolean().default(true),
      // No lower limit above 1: editor and display never knew one, and at the counter three
      // rows fit under a form (maintenance run 927, ADR 0401).
      pageSize: z.number().int().min(1).max(1000).default(25),
      exportCsv: z.boolean().optional(),
      exportXlsx: z.boolean().optional(),
      exportJson: z.boolean().optional(),
      striped: z.boolean().optional(),
      compact: z.boolean().optional(),
      resizableColumns: z.boolean().optional(),
      movableColumns: z.boolean().optional(),
      headerMenu: z.boolean().optional(),
      // `single`/`multi` are offered by the editor and read by the table (ADR 0401: they were missing here).
      selectable: z
        .union([z.boolean(), z.enum(['single', 'multi', 'highlight']), z.literal('')])
        .optional(),
      groupBy: z.string().optional(),
      pendingParamsMessage: z.string().optional(),
    })
    .default({}),
});

export type TableConfig = z.infer<typeof tableConfigSchema>;

// --- Chart ---

const datasetDefSchema = z.object({
  field: z.string(),
  label: z.string(),
  color: z.string().optional(),
});

export const chartConfigSchema = baseElementConfigSchema.extend({
  /** Heading in the element (O14). */
  title: z.string().optional(),
  chartType: z.enum(['bar', 'line', 'pie', 'doughnut', 'radar', 'scatter', 'bubble']),
  labelColumn: z.string(),
  datasetColumns: z.array(datasetDefSchema),
  options: z
    .object({
      stacked: z.boolean().optional(),
      legend: z.boolean().optional(),
      legendPosition: z.enum(['top', 'bottom', 'left', 'right']).optional(),
      aspectRatio: z.number().positive().optional(),
      tension: z.number().min(0).max(1).optional(),
      fill: z.boolean().optional(),
      colors: z.array(z.string()).optional(),
    })
    .default({}),
});

export type ChartConfig = z.infer<typeof chartConfigSchema>;

// --- KPI ---

/** The tones (ADR 0484) — the same as `TOENE` in `@morfira/builder-shared`. */
export const tonSchema = z.enum(['neutral', 'info', 'gut', 'warnung', 'kritisch']);

/**
 * Threshold of the tile: from `value` on, `tone` (ADR 0484) and/or the older free digit color `color` applies.
 */
const kachelSchwelleSchema = z
  .object({ value: z.number(), color: z.string().optional(), tone: tonSchema.optional() })
  .refine((s) => s.color !== undefined || s.tone !== undefined, {
    message: 'Eine Schwelle braucht »tone« oder »color«.',
  });

export const kpiConfigSchema = baseElementConfigSchema.extend({
  label: localizableString,
  valueColumn: z.string().default('value'),
  /** Icon `"<set>:<name>"` — visible from look generation 2 (ADR 0484). */
  icon: z.string().optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  trendColumn: z.string().optional(),
  trendFormat: z.enum(['percent', 'absolute']).optional(),
  thresholds: z.array(kachelSchwelleSchema).optional(),
  /** Subline, `${row.<column>}` allowed (ADR 0484). */
  subtitle: localizableString.optional(),
  /** Column of the source as a subline (ADR 0484). */
  subtitleColumn: z.string().optional(),
  /** Fixed tone; thresholds with `tone` take precedence (ADR 0484). */
  tone: tonSchema.optional(),
  /** Click target: `/app/page?filter=…`, `?x=1` or `#tab=identifier` (ADR 0484). */
  url: z.string().optional(),
});

export type KpiConfig = z.infer<typeof kpiConfigSchema>;

// --- Button ---

const actionDefSchema = z.object({
  type: z.enum(['navigate', 'reload_data', 'emit_event', 'run_action', 'api_call']),
  url: z.string().optional(),
  eventName: z.string().optional(),
  actionId: z.number().int().positive().optional(),
  params: z.record(z.unknown()).optional(),
  /** run_action: result variable → element ref; values flow back into the page after the run. */
  resultMappings: z.record(z.string()).optional(),
});

export const buttonConfigSchema = baseElementConfigSchema.extend({
  label: localizableString,
  icon: z.string().optional(),
  variant: z.enum(['primary', 'secondary', 'danger', 'ghost']).default('primary'),
  action: actionDefSchema,
  confirm: z.object({ title: z.string(), text: z.string() }).optional(),
});

export type ButtonConfig = z.infer<typeof buttonConfigSchema>;

// --- Input ---

export const inputConfigSchema = baseElementConfigSchema.extend({
  paramKey: z.string(),
  label: localizableString,
  helpText: localizableString.optional(),
  defaultValue: z.string().optional(),
  required: z.boolean().optional(),
  autoApply: z.boolean().optional(),
});

export type InputConfig = z.infer<typeof inputConfigSchema>;

// --- Text ---

export const textConfigSchema = baseElementConfigSchema.extend({
  content: localizableString,
  renderAs: z.enum(['markdown', 'html', 'plain']).default('markdown'),
});

export type TextConfig = z.infer<typeof textConfigSchema>;

// --- Threshold-driven visualizations (Phase 12) ---

const thresholdSchema = z.object({ value: z.number(), color: z.string() });

export const gaugeConfigSchema = baseElementConfigSchema.extend({
  label: localizableString.optional(),
  valueColumn: z.string().default('value'),
  min: z.number().optional(),
  max: z.number().optional(),
  unit: z.string().optional(),
  thresholds: z.array(thresholdSchema).optional(),
});
export type GaugeConfig = z.infer<typeof gaugeConfigSchema>;

export const progressConfigSchema = baseElementConfigSchema.extend({
  label: localizableString.optional(),
  valueColumn: z.string().default('value'),
  max: z.number().optional(),
  showValue: z.boolean().optional(),
  unit: z.string().optional(),
  /** Threshold with `tone` (from look generation 2, ADR 0495) and/or the older color `color`. */
  thresholds: z.array(kachelSchwelleSchema).optional(),
  /** Fixed tone of the bar; thresholds with `tone` take precedence (ADR 0495). */
  tone: tonSchema.optional(),
});
export type ProgressConfig = z.infer<typeof progressConfigSchema>;

export const statusConfigSchema = baseElementConfigSchema.extend({
  label: localizableString.optional(),
  valueColumn: z.string().default('value'),
  /** Per value label and tone (ADR 0495) or the older color `color`. */
  mappings: z
    .array(
      z.object({
        value: z.string(),
        label: z.string().optional(),
        color: z.string().optional(),
        tone: tonSchema.optional(),
      })
    )
    .optional(),
  defaultColor: z.string().optional(),
  defaultLabel: z.string().optional(),
  /** Tone when no mapping applies (ADR 0495). */
  defaultTone: tonSchema.optional(),
});
export type StatusConfig = z.infer<typeof statusConfigSchema>;

// --- Link / Html / Iframe (Phase 12) ---

export const linkConfigSchema = baseElementConfigSchema.extend({
  label: localizableString.optional(),
  url: z.string().optional(),
  target: z.enum(['_self', '_blank']).default('_self'),
  variant: z.enum(['link', 'button']).default('link'),
});
export type LinkConfig = z.infer<typeof linkConfigSchema>;

// --- Page header (ADR 0482) ---

/** An action of the page header: open a page, send an event or run a flow. */
const pageHeaderActionSchema = z.object({
  label: localizableString.optional(),
  type: z.enum(['navigate', 'emit_event', 'run_action']).default('navigate'),
  url: z.string().optional(),
  eventName: z.string().optional(),
  actionId: z.number().int().positive().optional(),
  reloadRefs: z.union([z.string(), z.array(z.string())]).optional(),
});

export const pageHeaderConfigSchema = baseElementConfigSchema.extend({
  /** Empty: the name of the page (`meta.title`). */
  title: localizableString.optional(),
  /** One sentence of purpose under the title. */
  description: localizableString.optional(),
  primaryAction: pageHeaderActionSchema.optional(),
  secondaryAction: pageHeaderActionSchema.optional(),
});
export type PageHeaderConfig = z.infer<typeof pageHeaderConfigSchema>;

export const htmlConfigSchema = baseElementConfigSchema.extend({
  content: localizableString.optional(),
});
export type HtmlConfig = z.infer<typeof htmlConfigSchema>;

// --- Form / Filter (Phase 12) ---

export const formConfigSchema = baseElementConfigSchema.extend({
  title: localizableString.optional(),
  layout: z.enum(['row', 'column', 'grid']).default('row'),
  gap: z.number().int().min(0).optional(),
  gridCols: z.number().int().positive().optional(),
  children: z.array(z.number().int().positive()).default([]),
  applyLabel: localizableString.optional(),
  showReset: z.boolean().optional(),
  resetLabel: localizableString.optional(),
});
export type FormConfig = z.infer<typeof formConfigSchema>;

// --- SQL editor / SQL builder (read-only query elements) ---

// `connectorId` undefined ⇒ local pool (postgres). `dialect` controls highlighting/SQL generation
// in the viewer (default postgres), decoupled from the admin-only connector listing.
const sqlDialectSchema = z.enum(['postgres', 'mssql', 'mysql', 'mariadb']);

export const sqlEditorConfigSchema = baseElementConfigSchema.extend({
  connectorId: z.number().int().positive().optional(),
  dialect: sqlDialectSchema.optional(),
  query: z.string().default(''),
  autoRun: z.boolean().optional(),
  resultLimit: z.number().int().positive().max(1000).optional(),
});
export type SqlEditorConfig = z.infer<typeof sqlEditorConfigSchema>;

export const sqlBuilderConfigSchema = baseElementConfigSchema.extend({
  connectorId: z.number().int().positive().optional(),
  dialect: sqlDialectSchema.optional(),
  model: sqlQueryModelSchema.optional(),
  // Last generated SQL — single source for execution, derived from the model.
  query: z.string().default(''),
  resultLimit: z.number().int().positive().max(1000).optional(),
});
export type SqlBuilderConfig = z.infer<typeof sqlBuilderConfigSchema>;

export const iframeConfigSchema = baseElementConfigSchema.extend({
  url: z.string().optional(),
  heightPx: z.number().int().positive().optional(),
  allowedDomains: z.array(z.string()).optional(),
  allowScripts: z.boolean().optional(),
  allowSameOrigin: z.boolean().optional(),
  allowForms: z.boolean().optional(),
  allowPopups: z.boolean().optional(),
});
export type IframeConfig = z.infer<typeof iframeConfigSchema>;
