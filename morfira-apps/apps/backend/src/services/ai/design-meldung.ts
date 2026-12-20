import type { BuilderProblem } from '@morfira/builder-shared';

/**
 * English repair wording per design finding, for the model (Mehrsprachigkeit AP9) — the person reads
 * the finding through its key (`problems.…`) in the panel and the editor. A module of its own because
 * two paths need it: self-repair (`builder-validate.ts`) and the response of `layout_page`
 * (`layout-befunde.ts`, ADR 0391).
 */
export function designMessage(slug: string, p: BuilderProblem): string {
  const q = (k: string) => String(p.messageParams?.[k] ?? '');
  switch (p.messageKey) {
    case 'problems.designWideElementNarrow':
      return `Page "${slug}": "${q('element')}" is only ${q('width')} columns wide — wide types (table/board/calendar) need at least 8 of 12 columns.`;
    case 'problems.designOrphanHalf':
      return `Page "${slug}": "${q('element')}" stands alone at half width in its row — the right half stays empty (put a partner next to it or use full width).`;
    case 'problems.designUnevenRow':
      return `Page "${slug}": row with uneven heights (${q('elements')}).`;
    case 'problems.designNoHeader':
      return `Page "${slug}" starts without a header: the first element at the top left is neither a page-header nor a text/markdown that begins with a heading.`;
    case 'problems.designManyWidths':
      return `Page "${slug}" uses ${q('count')} different column widths besides full width — the grid gets lost (at most 3; KPI tiles do not count).`;
    case 'problems.designVerticalGap':
      return `Page "${slug}": dead vertical gap of ${q('rows')} grid rows between two rows.`;
    case 'problems.designKpiRowUneven':
      return `Page "${slug}": KPI row unaligned (${q('elements')}) — the same width and height for each tile.`;
    case 'problems.designNoMobileLayout':
      return `Page "${slug}" has ${q('count')} elements but no mobile layout.`;
    case 'problems.designFillCrowded':
      return `Page "${slug}": ${q('rows')} grid rows still sit below the filling element "${q('element')}" — they take its room (put these elements above it or set "fill" on the lower section).`;
    case 'problems.designContainerClipped':
      return `Page "${slug}": the tabs block "${q('name')}" is ${q('h')} grid rows tall, its tallest tab needs about ${q('needed')} — the rest lies below an inner scroll edge. Call layout_page again (it now computes the height itself) or mark the section with fill: true.`;
    case 'problems.designSlotAllFull':
      return `Page "${slug}": in the container "${q('name')}", ${q('count')} input fields run full width one below the other. Give the children a slotSpan (twelfths of the slot width, e.g. 6 + 6 or 8 + 4) — via update_element in their config; what adds up to 12 stands side by side.`;
    case 'problems.designButtonFullWide':
      return `Page "${slug}": the button "${q('element')}" is full width (fullWidth: true) in a wide area. Remove fullWidth or give the button a slotSpan in its slot (e.g. 4 next to a field with 8).`;
    case 'problems.designFillBelowFold':
      return `Page "${slug}": the filling element "${q('element')}" only starts at grid row ${q('rows')} — on a scrolling page it can fill nothing there: the page scrolls, and the table scrolls inside once more. Remove "fill" and choose the page size (options.pageSize) so that the rows fit the height, or put the filling section directly below the header.`;
    case 'problems.designViewportWithoutFill':
      return `Page "${slug}" is set up as a workspace (fit "viewport"), but no element fills it — mark a section in layout_page with fill: true.`;
    default:
      return `Page "${slug}": design hint ${p.messageKey}.`;
  }
}
