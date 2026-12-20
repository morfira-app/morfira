/**
 * What the design linter finds in a freshly calculated layout — for the response of
 * `layout_page` (demo finding A9, ADR 0391).
 *
 * Before, only `check_app` found the findings, and the assistant called `layout_page` again: in the
 * architecture office 27 times in ten runs, up to three times per page, and empty areas remained. Now
 * the finding is in the same response, with the counter-proposal **in sections** — the language in
 * which `layout_page` is called. No proposal names coordinates, the tool calculates them.
 */
import {
  collectDesignProblems,
  type DesignElement,
  type DesignKontext,
  type DesignLayouts,
} from '@morfira/builder-shared';
import { designMessage } from './design-meldung.js';

export interface LayoutBefund {
  rule: string;
  elementId?: number;
  message: string;
  /** What must be different in the next `layout_page` call. */
  fix?: string;
}

/** Counter-proposals in section kinds — only for findings that the section choice causes. */
const FIX: Record<string, string> = {
  'problems.designFillCrowded':
    'Put fill: true on the LAST section only, or move the sections below the filling one above it.',
  'problems.designNoHeader':
    'Add a page-header element (title, one sentence of purpose, the main action) — layout_page puts it in the top "page-header" section. Do not build the header from a text element.',
  'problems.designWideElementNarrow':
    'Put the table/board/calendar in a "main" or "full" section — kpi-row, filter-bar and split columns are too narrow for it.',
  'problems.designOrphanHalf': 'Give it a partner in a "split" section, or put it in "full".',
  'problems.designManyWidths':
    'Use fewer column layouts on one page: at most three of split (6+6 or 4+4+4), main+side (8+4) and form.',
  'problems.designViewportWithoutFill': 'Mark the main table/board section with fill: true.',
  'problems.designFillBelowFold':
    'Remove fill: true from that section — it starts too far down: the page scrolls and the table scrolls inside. Either move the filling section directly under the page-header, or drop fill and give the table an options.pageSize whose rows fit its height.',
};

export function layoutBefunde(
  slug: string,
  elements: DesignElement[],
  layouts: DesignLayouts,
  /** Generation and page title (ADR 0486) — the same calculation as `check_app` and self-repair. */
  kontext: DesignKontext = {}
): LayoutBefund[] {
  return collectDesignProblems(elements, layouts, undefined, kontext).map((p) => ({
    rule: p.messageKey.replace(/^problems\./, ''),
    ...(typeof p.targetId === 'number' ? { elementId: p.targetId } : {}),
    message: designMessage(slug, p),
    ...(FIX[p.messageKey] ? { fix: FIX[p.messageKey] } : {}),
  }));
}
