import type { ReactNode } from 'react';
import type { ReportPalette } from '../report-palette.js';
import { localizeDeep, resolveTokens } from '@morfira/token-resolver';
import type { ContextTree } from '@morfira/types';
import type { ReportAlign, ReportBlock, ReportBlockType } from '@morfira/zod-schemas';

import type { ReportData, ReportFormats, ReportImages } from '../types.js';

/** Font sizes of the three heading levels. */
export const HEADING_SIZE: Record<1 | 2 | 3, number> = { 1: 22, 2: 16, 3: 13 };

/** Pie-segment colours (only one accent colour is configured, so segments cycle a fixed palette). */
const CHART_PALETTE = [
  '#2563eb',
  '#16a34a',
  '#ea580c',
  '#9333ea',
  '#dc2626',
  '#0891b2',
  '#ca8a04',
  '#db2777',
];

/**
 * Palette colour for segment `i` (typed `string` despite noUncheckedIndexedAccess).
 *
 * With an accent color (ADR 0096) it is the **first** color: the first segment of a chart carries
 * the app's color, the others stay distinguishable. Deriving a whole palette from one accent
 * would be possible, but it would lose its only purpose — separating segments.
 */
export function paletteColor(i: number, accent?: string): string {
  const reihe = accent ? [accent, ...CHART_PALETTE.filter((c) => c !== accent)] : CHART_PALETTE;
  return reihe[i % reihe.length] ?? '#2563eb';
}

/** Flatten a `$i18n` value then substitute `${tokens}`. */
export function resolveStr(value: unknown, ctx: ContextTree, locale: string): string {
  const flat = localizeDeep(value, locale);
  return resolveTokens(typeof flat === 'string' ? flat : String(flat ?? ''), ctx, false);
}

/** Text alignment as flex alignment of the enclosing row (image/signature/QR code). */
export function alignToFlex(align: ReportAlign): 'flex-start' | 'center' | 'flex-end' {
  return align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start';
}

/**
 * The block type behind a type key — as in the editor counterpart `report-block-fields/`
 * (rule 15k): `ReportBlock` is a discriminated union, every block component works on
 * its narrowed variant.
 */
export type BlockOf<T extends ReportBlockType> = Extract<ReportBlock, { type: T }>;

/**
 * Contract of every block component. The dispatcher always passes the same set of props; `B` narrows
 * the block to the variant that the respective component renders.
 */
export interface BlockViewProps<B extends ReportBlock = ReportBlock> {
  block: B;
  data: ReportData;
  ctx: ContextTree;
  locale: string;
  /** The paper palette (ADR 0096) — every block takes its colors from here instead of from hex values. */
  palette: ReportPalette;
  /** Preloaded images (ADR 0170) — set when rendering on the server, see `ReportDocumentProps`. */
  images?: ReportImages | undefined;
  /** How numbers, dates and amounts look (ADR 0590), see `ReportDocumentProps`. */
  formats?: ReportFormats | undefined;
  /**
   * Renders a child block. Only `columns` needs it — the renderer is thereby the only
   * registry here that knows recursion. Deliberately a prop instead of an import of the dispatcher:
   * registry → ColumnsBlock → dispatcher → registry would be a circular import that breaks with `undefined`
   * depending on module order. This way the recursion is explicit and testable.
   */
  renderChild: (block: ReportBlock) => ReactNode;
}
