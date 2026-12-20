import { createElement } from 'react';
import type { Appearance } from '@morfira/builder-shared';
import { getBranding } from './instance-settings.js';
import { renderToBuffer } from '@react-pdf/renderer';
import type { Pool, PoolClient } from 'pg';
import { ReportDocument, reportPalette, type ReportData } from '@morfira/report-renderer';
import { reportConfigSchema, type ReportBlock, type ReportConfig } from '@morfira/zod-schemas';
import type { ContextTree } from '@morfira/types';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { runDataSourceQuery } from './data-source.js';
import { loadReportImages } from './report-images.js';
import { registerServerReportFonts } from './report-fonts.js';
import type { ExportArtifact } from './actions/types.js';
import { formatLocale, instanceCurrency, instanceDefaultLocale } from './locale.js';

/**
 * Report renderer (service layer). Loads a report template, resolves the data sources of the
 * table blocks **read-only** (shared `runDataSourceQuery` path, local pool + connector)
 * and renders the template with the shared `@morfira/report-renderer` (`ReportDocument`, runs
 * server + client) to a PDF. Used by the `render_report` action step (artifact → download/email)
 * and by the editor preview endpoint (data map only).
 */

type Db = Pool | PoolClient;

export interface LoadedReport {
  name: string;
  config: ReportConfig;
}

/** Load + validate a saved report template (app-scoped). Throws `AppError(404)` if missing. */
export async function loadReportConfig(
  db: Db,
  appId: number,
  reportId: number
): Promise<LoadedReport> {
  const { rows } = await db.query(
    `SELECT name, config FROM app.application_report
     WHERE id = $1 AND app_id = $2 AND is_active = true`,
    [reportId, appId]
  );
  const row = rows[0] as { name: string; config: unknown } | undefined;
  if (!row) throw new AppError(404, 'NOT_FOUND', `Report ${reportId} not found`);
  return { name: row.name, config: reportConfigSchema.parse(row.config) };
}

/** Flatten the block tree (descends into `columns` containers) so nested data blocks resolve too. */
function flattenBlocks(blocks: ReportBlock[]): ReportBlock[] {
  const out: ReportBlock[] = [];
  for (const b of blocks) {
    out.push(b);
    if (b.type === 'columns') {
      for (const col of b.columns) out.push(...flattenBlocks(col as ReportBlock[]));
    }
  }
  return out;
}

/**
 * Resolve every data-backed block's rows (`table` and `chart`) into a block-id-keyed map. A block
 * with `sourceKey` reads from the run vars; a block with a `dataSource` runs it read-only against the
 * local pool/connector. Descends into `columns` containers. Independent blocks resolve in parallel
 * (Coding-Regel 26).
 */
export async function resolveReportData(
  config: ReportConfig,
  context: ContextTree,
  vars: Record<string, unknown> = {}
): Promise<ReportData> {
  const data: ReportData = {};
  await Promise.all(
    flattenBlocks(config.blocks).map(async (block) => {
      if (block.type !== 'table' && block.type !== 'chart') return;
      if (block.sourceKey) {
        const v = vars[block.sourceKey];
        data[block.id] = Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
        return;
      }
      if (block.dataSource) {
        const result = await runDataSourceQuery(
          block.dataSource as Record<string, unknown>,
          context,
          false,
          false,
          true
        );
        data[block.id] = (result.rows ?? []) as Record<string, unknown>[];
      } else {
        data[block.id] = [];
      }
    })
  );
  return data;
}

export interface RenderReportOptions {
  appId: number;
  reportId: number;
  context: ContextTree;
  vars?: Record<string, unknown>;
  filename?: string;
  db?: Db;
}

/** Render a saved report to a base64 PDF artifact (the `render_report` step delivery format). */
export async function renderReport(opts: RenderReportOptions): Promise<ExportArtifact> {
  const db = opts.db ?? pool;
  const { name, config } = await loadReportConfig(db, opts.appId, opts.reportId);
  const locale = opts.context.sys.LOCALE || instanceDefaultLocale();
  // The server loads images itself, checked, before rendering (ADR 0170) — the renderer gets only
  // bytes, never an address that `@react-pdf` would read or fetch itself.
  const [data, images] = await Promise.all([
    resolveReportData(config, opts.context, opts.vars ?? {}),
    loadReportImages(config, opts.context, locale, opts.appId),
  ]);
  /*
   * The appearance on paper (ADR 0096). A branded app printed an unbranded PDF until now —
   * the last edge at which the cascade ended.
   *
   * The palette resolves **always light**: a report is paper. And it does not fail on the
   * appearance: if it is missing, exactly the previous default comes out.
   */
  const [{ appearance: instanzBild }, appMeta] = await Promise.all([
    getBranding(),
    db.query<{ meta: Record<string, unknown> }>('SELECT meta FROM app.application WHERE id = $1', [
      opts.appId,
    ]),
  ]);
  const palette = reportPalette(
    (instanzBild ?? undefined) as Appearance | undefined,
    appMeta.rows[0]?.meta?.['theme'] as Appearance | undefined
  );
  // ReportDocument wraps react-pdf's <Document>; renderToBuffer types the top element as
  // ReactElement<DocumentProps>, so we cast through the function's own parameter type.
  const element = createElement(ReportDocument, {
    template: config,
    data,
    context: opts.context,
    locale,
    palette,
    images,
    // Language plus region of the instance, and its currency (ADR 0590).
    formats: { locale: formatLocale(locale), currency: instanceCurrency() },
  }) as Parameters<typeof renderToBuffer>[0];
  // Embedded font instead of Helvetica (ADR 0318) — otherwise the report is no good as the visual part of a PDF/A.
  registerServerReportFonts();
  const buffer = await renderToBuffer(element);
  return {
    filename: opts.filename ?? `${name}.pdf`,
    mimeType: 'application/pdf',
    base64: Buffer.from(buffer).toString('base64'),
  };
}
