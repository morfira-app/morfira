/**
 * Page archetypes for the agent build path (ADR 0016).
 * Data, not code: an archetype names a proven page pattern as an ordered list of section kinds.
 * The registry feeds the layout_page tool description (single source — the agent picks a
 * pattern instead of inventing structure); the grammar itself is enforced by the composer.
 * A new archetype is a new entry here, never a special case in the composer.
 *
 * **Page types instead of one recipe (ADR 0487):** The `hint` is the source for the pattern of *one*
 * page type — which sections, which variants, whether it fills or scrolls. The rules that apply to
 * every page type (header, tiles, one main list, master data, no pointer page, fill or scroll) are
 * not stated here but authoritatively in the help `design.seiten-anatomie` and, in short form, in the
 * system prompt. A `hint` does not repeat them — it applies them. It is shown to the model on every
 * call (description of `layout_page`); the help is read only on request. That is why this holds what
 * the model needs to know when arranging a page.
 */
import type { SectionKind } from './layout-composer.js';

export interface PageArchetype {
  key: string;
  /** Pattern of this page type with its variants (2–3 short sentences), shown in the tool definition. */
  hint: string;
  /** The section kinds that make up the pattern, in visual order (top to bottom). */
  sections: SectionKind[];
  /**
   * The section that is meant to fill the rest of the screen height (ADR 0187) — for pages whose
   * core is a long list or a board. The agent sets `fill: true` there.
   */
  fill?: SectionKind;
  /**
   * `viewport` = work surface: the page never scrolls, the filling element scrolls inside (ADR 0187,
   * 0487). Only with `fill`. If missing, the page is a scrolling page.
   */
  fit?: 'viewport';
}

export const PAGE_ARCHETYPES: PageArchetype[] = [
  {
    // Start page (demo finding EL7, ADR 0487): several lists sit in ONE tabs element with a
    // counter, not stacked — the tiles jump to the matching tab.
    key: 'startseite',
    hint: 'start page / today: page-header with the day\'s main action; 3–4 tiles, each jumping to a tab ("#<urlKey>=<tab key>") or a filtered page; ONE tabs element in "full" holds the lists (count: true per tab)',
    sections: ['page-header', 'kpi-row', 'full'],
  },
  {
    key: 'stammdaten',
    hint: 'master data (customers, articles, staff): ONE table filling the screen, new rows in a dialog, edits in the row — generate_crud_page builds it (form "dialog"; "list" for few short fields); no header element, no tiles',
    sections: ['full'],
    fill: 'full',
    fit: 'viewport',
  },
  {
    key: 'liste-detail',
    hint: 'cases worked one by one (requests, defects): table in "main", the selected row\'s record-form or detail-card in "side"; filter-bar only for filters the table lacks. generate_crud_page form "master-detail" builds it',
    sections: ['page-header', 'filter-bar', 'main', 'side'],
    // No work surface: on a tablet the detail column slides below the list, so the page must be able
    // to scroll there (`generate_crud_page` therefore sets `viewport` only on desktop).
    fill: 'main',
  },
  {
    key: 'erfassung',
    hint: "own data-entry page (e.g. time sheet on a tablet): ONE centered form, nothing else; entry that belongs to a list goes into a dialog on that list's page instead",
    sections: ['page-header', 'form'],
  },
  {
    key: 'arbeitsvorrat',
    hint: 'approvals/tasks: ONE board or inbox filling the screen; tiles only if each filters it by a state',
    sections: ['page-header', 'kpi-row', 'full'],
    fill: 'full',
    fit: 'viewport',
  },
  {
    // Scheduling of deployments/resources (ADR 0308): the calendar fills the rest of the screen. A
    // list below it would take its space (the design linter reports that); it belongs on a page of
    // its own. The appointment dialog is a container — its children sit in no section.
    key: 'planung',
    hint: 'scheduling/dispatch: ONE calendar filling the screen (week or resources view), the page-header action opens the booking dialog; unscheduled items get their own page',
    sections: ['page-header', 'full'],
    fill: 'full',
    fit: 'viewport',
  },
  {
    key: 'dashboard',
    hint: 'analysis/report, not the start page: charts answering one question each, a pair in "split"; tiles only if each leads to its rows; at most one table below',
    sections: ['page-header', 'kpi-row', 'split', 'full'],
  },
  {
    key: 'monitor',
    hint: 'operations/intake: tiles with a tone that lead to their events, one full-width trend chart, the event table below',
    sections: ['page-header', 'kpi-row', 'full', 'full'],
  },
];

export function findPageArchetype(key: string): PageArchetype | undefined {
  return PAGE_ARCHETYPES.find((a) => a.key === key);
}
