import type { ContextTree } from '@morfira/types';
import type { ReportConfig } from '@morfira/zod-schemas';
import type { ReportPalette } from './report-palette.js';

/** Resolved table data, keyed by the block id that owns the `dataSource`/`sourceKey`. */
export type ReportData = Record<string, Record<string, unknown>[]>;

/**
 * Why an image is not printed — as a kind, not as plain text: the placeholder stands in the PDF,
 * and every viewer of the app sees the PDF. Whether an address is "private" is none of their business.
 */
export type ReportImageFailure = 'blocked' | 'unreachable' | 'format' | 'missing';

/**
 * Preloaded images per block `id` (ADR 0170). An entry is either a `data:` URI with
 * checked PNG/JPEG bytes or the reason why the image is dropped. An image block without an address
 * has no entry.
 */
export type ReportImages = Record<string, { src: string } | { failure: ReportImageFailure }>;

/** Formatting of a report (ADR 0590). */
export interface ReportFormats {
  /** Language plus region, e.g. `en-DE`. */
  locale: string;
  /** ISO 4217, e.g. `EUR`. */
  currency: string;
}

export interface ReportDocumentProps {
  template: ReportConfig;
  /** Pre-resolved table rows (resolution happens server-side, never inside the renderer). */
  data: ReportData;
  /** Token + `$i18n` resolution context (sys/user/app/vars …). */
  context: ContextTree;
  /** Active UI locale for `$i18n` flattening. */
  locale?: string;
  /**
   * How numbers, dates and amounts look (ADR 0590): language plus region (`en-DE`) and the currency of
   * amounts without one of their own. Without it a table formats with `locale` and EUR.
   */
  formats?: ReportFormats;
  /**
   * The appearance on paper (ADR 0096). Without a value the report prints as before —
   * `DEFAULT_REPORT_PALETTE` is exactly the values that were hard-wired until now.
   */
  palette?: ReportPalette;
  /**
   * Images preloaded on the server (ADR 0170). **Set ⇒ the image block shows only what is
   * here**, never the address from the template: `@react-pdf` reads a path via `fs.readFile` and
   * fetches an address via `fetch` — without a guard, without a time limit, and the address can be determined via
   * `${params.*}` from the request. The backend therefore always sets it; the preview in the
   * browser leaves it out (there the admin's browser loads, not the server).
   */
  images?: ReportImages;
}
