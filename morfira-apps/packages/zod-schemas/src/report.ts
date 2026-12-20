import { z } from 'zod';
import { localizableString } from './element-configs.js';
import { dataSourceSchema } from './data-source.js';

/**
 * Report editor (PDF reports). A report template (`application_report`) is a JSON-first
 * template: a page configuration plus an ordered list of blocks (flow layout). Blocks
 * are modeled as a discriminated union — a new block type is data (schema + a branch in the
 * properties panel + a mapper branch in the shared `@morfira/report-renderer`), not a renderer special case.
 * Tables bind data via a `dataSource` (SQL/connector) or via `sourceKey` from the
 * action `vars`; texts use `${tokens}` + `$i18n` locale objects.
 */

export const reportPageSizeSchema = z.enum(['A4', 'Letter']);
export type ReportPageSize = z.infer<typeof reportPageSizeSchema>;

export const reportOrientationSchema = z.enum(['portrait', 'landscape']);
export type ReportOrientation = z.infer<typeof reportOrientationSchema>;

export const reportAlignSchema = z.enum(['left', 'center', 'right']);
export type ReportAlign = z.infer<typeof reportAlignSchema>;

const blockBase = { id: z.string().min(1) };

export const reportTextBlockSchema = z.object({
  ...blockBase,
  type: z.literal('text'),
  content: localizableString.default(''),
  fontSize: z.number().int().min(6).max(72).default(11),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  align: reportAlignSchema.default('left'),
  color: z.string().default('#111827'),
});

export const reportHeadingBlockSchema = z.object({
  ...blockBase,
  type: z.literal('heading'),
  content: localizableString.default(''),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
  align: reportAlignSchema.default('left'),
  color: z.string().default('#111827'),
});

export const reportCellFormatSchema = z.enum(['text', 'number', 'currency', 'date']);
export type ReportCellFormat = z.infer<typeof reportCellFormatSchema>;

export const reportColumnSummarySchema = z.enum(['none', 'sum', 'avg', 'count']);
export type ReportColumnSummary = z.infer<typeof reportColumnSummarySchema>;

export const reportTableColumnSchema = z.object({
  field: z.string().min(1),
  header: z.string().default(''),
  width: z.number().positive().optional(),
  align: reportAlignSchema.default('left'),
  /** Cell formatting (number/currency/date); `text` leaves the raw value unchanged. */
  format: reportCellFormatSchema.default('text'),
  /** Aggregate in the summary row (when `showSummary` is active). */
  summary: reportColumnSummarySchema.default('none'),
});
export type ReportTableColumn = z.infer<typeof reportTableColumnSchema>;

export const reportTableBlockSchema = z.object({
  ...blockBase,
  type: z.literal('table'),
  /** Own data source (SQL/connector). Resolved server-side, read-only, at render time. */
  dataSource: dataSourceSchema.optional(),
  /** Alternatively: rows from the action `vars` (`${vars.<sourceKey>}`). */
  sourceKey: z.string().optional(),
  columns: z.array(reportTableColumnSchema).default([]),
  fontSize: z.number().int().min(5).max(24).default(9),
  striped: z.boolean().default(true),
  /** Summary row at the end of the table from the `column.summary` aggregates. */
  showSummary: z.boolean().default(false),
});
export type ReportTableBlock = z.infer<typeof reportTableBlockSchema>;

export const reportImageBlockSchema = z.object({
  ...blockBase,
  type: z.literal('image'),
  src: z.string().default(''),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  align: reportAlignSchema.default('left'),
});

export const reportKpiBlockSchema = z.object({
  ...blockBase,
  type: z.literal('kpi'),
  label: localizableString.default(''),
  value: z.string().default(''),
  color: z.string().default('#2563eb'),
});

export const reportSpacerBlockSchema = z.object({
  ...blockBase,
  type: z.literal('spacer'),
  height: z.number().min(0).max(400).default(16),
});

export const reportDividerBlockSchema = z.object({
  ...blockBase,
  type: z.literal('divider'),
  color: z.string().default('#d1d5db'),
});

export const reportPageBreakBlockSchema = z.object({
  ...blockBase,
  type: z.literal('pageBreak'),
});

/** Field-value pairs (document header: “Kunde: …, Rechnungsnr.: …” (customer, invoice no.)). Values support `${token}`. */
export const reportKeyValueRowSchema = z.object({
  label: localizableString.default(''),
  value: z.string().default(''),
});
export type ReportKeyValueRow = z.infer<typeof reportKeyValueRowSchema>;

export const reportKeyValueBlockSchema = z.object({
  ...blockBase,
  type: z.literal('keyValue'),
  rows: z.array(reportKeyValueRowSchema).default([]),
  labelWidth: z.number().int().min(40).max(400).default(120),
  fontSize: z.number().int().min(6).max(24).default(10),
  color: z.string().default('#111827'),
});

/** List (bulleted or numbered). */
export const reportListBlockSchema = z.object({
  ...blockBase,
  type: z.literal('list'),
  items: z.array(localizableString).default([]),
  ordered: z.boolean().default(false),
  fontSize: z.number().int().min(6).max(24).default(11),
  color: z.string().default('#111827'),
});

/** Colored note/summary box. */
export const reportCalloutBlockSchema = z.object({
  ...blockBase,
  type: z.literal('callout'),
  title: localizableString.default(''),
  content: localizableString.default(''),
  background: z.string().default('#eff6ff'),
  borderColor: z.string().default('#3b82f6'),
  color: z.string().default('#1e3a8a'),
  fontSize: z.number().int().min(6).max(24).default(10),
});

/** Signature line with label (contracts/forms). */
export const reportSignatureBlockSchema = z.object({
  ...blockBase,
  type: z.literal('signature'),
  label: localizableString.default(''),
  align: reportAlignSchema.default('left'),
  width: z.number().int().min(80).max(500).default(220),
});

/** Diagonal watermark across the whole page (e.g. “ENTWURF” (draft)). Rendered fixed. */
export const reportWatermarkBlockSchema = z.object({
  ...blockBase,
  type: z.literal('watermark'),
  text: localizableString.default('ENTWURF'),
  color: z.string().default('#e5e7eb'),
  fontSize: z.number().int().min(20).max(200).default(72),
  rotate: z.number().int().min(-90).max(90).default(-45),
});

export const reportChartTypeSchema = z.enum(['bar', 'line', 'pie']);
export type ReportChartType = z.infer<typeof reportChartTypeSchema>;

/** Chart (SVG). Data as with `table` via `dataSource`/`sourceKey`; one label+value per series. */
export const reportChartBlockSchema = z.object({
  ...blockBase,
  type: z.literal('chart'),
  chartType: reportChartTypeSchema.default('bar'),
  dataSource: dataSourceSchema.optional(),
  sourceKey: z.string().optional(),
  labelField: z.string().default('label'),
  valueField: z.string().default('value'),
  color: z.string().default('#2563eb'),
  height: z.number().int().min(60).max(500).default(180),
  title: localizableString.default(''),
});
export type ReportChartBlock = z.infer<typeof reportChartBlockSchema>;

/** QR code from a (token-capable) value. */
export const reportQrCodeBlockSchema = z.object({
  ...blockBase,
  type: z.literal('qrcode'),
  value: z.string().default(''),
  size: z.number().int().min(40).max(400).default(120),
  align: reportAlignSchema.default('left'),
  color: z.string().default('#000000'),
});

// ── Leaf blocks (all except the column container) ──────────────────────────────
// `columns` may contain these, but not itself — so the union stays free of recursion
// (nested columns are deliberately not provided for in v1).
export const reportLeafBlockSchema = z.discriminatedUnion('type', [
  reportTextBlockSchema,
  reportHeadingBlockSchema,
  reportTableBlockSchema,
  reportImageBlockSchema,
  reportKpiBlockSchema,
  reportSpacerBlockSchema,
  reportDividerBlockSchema,
  reportPageBreakBlockSchema,
  reportKeyValueBlockSchema,
  reportListBlockSchema,
  reportCalloutBlockSchema,
  reportSignatureBlockSchema,
  reportWatermarkBlockSchema,
  reportChartBlockSchema,
  reportQrCodeBlockSchema,
]);
export type ReportLeafBlock = z.infer<typeof reportLeafBlockSchema>;

/** Multi-column layout: per column an ordered list of leaf blocks (side by side). */
export const reportColumnsBlockSchema = z.object({
  ...blockBase,
  type: z.literal('columns'),
  columns: z.array(z.array(reportLeafBlockSchema)).default([]),
  gap: z.number().int().min(0).max(48).default(12),
});
export type ReportColumnsBlock = z.infer<typeof reportColumnsBlockSchema>;

export const reportBlockSchema = z.discriminatedUnion('type', [
  reportTextBlockSchema,
  reportHeadingBlockSchema,
  reportTableBlockSchema,
  reportImageBlockSchema,
  reportKpiBlockSchema,
  reportSpacerBlockSchema,
  reportDividerBlockSchema,
  reportPageBreakBlockSchema,
  reportKeyValueBlockSchema,
  reportListBlockSchema,
  reportCalloutBlockSchema,
  reportSignatureBlockSchema,
  reportWatermarkBlockSchema,
  reportChartBlockSchema,
  reportQrCodeBlockSchema,
  reportColumnsBlockSchema,
]);
export type ReportBlock = z.infer<typeof reportBlockSchema>;
export type ReportBlockType = ReportBlock['type'];

export const reportMarginSchema = z.object({
  top: z.number().min(0).default(40),
  right: z.number().min(0).default(40),
  bottom: z.number().min(0).default(40),
  left: z.number().min(0).default(40),
});

/**
 * Header/footer: three slots (left/center/right) that repeat on **every** page.
 * Texts support `${token}`; the placeholders `{page}`/`{pages}` are replaced at render time by the
 * current page number and the total page count respectively.
 */
export const reportHeaderFooterSchema = z.object({
  left: z.string().default(''),
  center: z.string().default(''),
  right: z.string().default(''),
});
export type ReportHeaderFooter = z.infer<typeof reportHeaderFooterSchema>;

export const reportPageSchema = z.object({
  size: reportPageSizeSchema.default('A4'),
  orientation: reportOrientationSchema.default('portrait'),
  margin: reportMarginSchema.default({ top: 40, right: 40, bottom: 40, left: 40 }),
  header: reportHeaderFooterSchema.optional(),
  footer: reportHeaderFooterSchema.optional(),
});
export type ReportPage = z.infer<typeof reportPageSchema>;

export const reportConfigSchema = z.object({
  page: reportPageSchema.default({
    size: 'A4',
    orientation: 'portrait',
    margin: { top: 40, right: 40, bottom: 40, left: 40 },
  }),
  blocks: z.array(reportBlockSchema).default([]),
});
export type ReportConfig = z.infer<typeof reportConfigSchema>;

export const createReportSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().optional(),
  config: reportConfigSchema,
});
export type CreateReportInput = z.infer<typeof createReportSchema>;

export const updateReportSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().optional(),
  config: reportConfigSchema.optional(),
  isActive: z.boolean().optional(),
});
export type UpdateReportInput = z.infer<typeof updateReportSchema>;

/** Editor preview: a (possibly unsaved) template + optional start vars → resolved data map. */
export const reportPreviewInputSchema = z.object({
  config: reportConfigSchema,
  vars: z.record(z.unknown()).optional(),
});
export type ReportPreviewInput = z.infer<typeof reportPreviewInputSchema>;
