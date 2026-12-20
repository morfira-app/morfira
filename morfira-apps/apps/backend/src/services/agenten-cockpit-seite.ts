import type { CockpitPageRequest } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import {
  freeSlug,
  type CrudElementSpec,
  type CrudLayout,
  type CrudPageSpec,
} from './crud-generator.js';
import { insertCrudPageSpec, slugTaken, takenSlugs } from './crud-generator-persist.js';
import { betriebsSprache, text } from './texte/index.js';

/**
 * **The agent cockpit as a page** (Apps ADR 0594).
 *
 * The cockpit is no element of its own but a page of ordinary elements over the two agent data
 * sources (ADR 0593) and the overview element. This file builds that page — pure and
 * deterministic, like the auto-CRUD generator it shares its persistence with — so that a builder
 * gets it with one click and then changes it like any other page: afterwards nothing ties it to
 * this generator.
 *
 * Every source reads `agentScope: 'app'` (the default): the page shows the agents of the app it
 * stands in. Who sees which row is decided by the server at every call, not here.
 */

/** Reference name of the overview — the list of runs below follows its selection. */
export const COCKPIT_UEBERSICHT_REF = 'agenten';
export const COCKPIT_SLUG = 'agenten';
/**
 * Days every part of the page looks back — the same for figures, tiles and the list: on the live
 * copy the figures said "4 runs" while a list of 14 days beside them stood empty.
 */
const TAGE = 30;

export interface CockpitPageOptions {
  title?: string;
  showInMenu?: boolean;
  /** Language of the texts the generator writes — the builder's. */
  sprache?: string;
}

/** Pure: the cockpit page — header, four figures, the agents, runs per day, latest runs. */
export function buildCockpitPage(opts: CockpitPageOptions = {}): CrudPageSpec {
  const sprache = opts.sprache ?? betriebsSprache();
  const t = (key: Parameters<typeof text>[1]) => text(sprache, key);
  const meta: Record<string, unknown> = {
    title: opts.title ?? t('inhalt.cockpitTitel'),
    icon: 'boxicons:bx-bot',
    ...(opts.showInMenu === false ? { showInMenu: false } : {}),
  };

  const kopf: CrudElementSpec = {
    elementType: 'page-header',
    refName: 'kopf',
    config: { title: meta['title'], description: t('inhalt.cockpitBeschreibung') },
    dataSource: null,
  };
  // One row of sums feeds all four tiles — one call to Core instead of four.
  const zahlen: CrudElementSpec = {
    elementType: 'metric-group',
    refName: 'zahlen',
    config: {
      metrics: [
        { label: t('inhalt.cockpitLaeufe'), column: 'runs' },
        {
          label: t('inhalt.cockpitWartet'),
          column: 'approvals_pending',
          // Deciding stays in oversight — the tile leads there.
          url: '/aufsicht',
          thresholds: [
            { value: 0, tone: 'gut' },
            { value: 1, tone: 'warnung' },
          ],
        },
        {
          label: t('inhalt.cockpitEingriffe'),
          column: 'intervention_rate',
          formatter: { type: 'percent' },
        },
        { label: t('inhalt.cockpitKosten'), column: 'cost', formatter: { type: 'money' } },
      ],
    },
    dataSource: { type: 'agent-metrics', metricsView: 'totals', days: TAGE },
  };
  const uebersicht: CrudElementSpec = {
    elementType: 'agent-overview',
    refName: COCKPIT_UEBERSICHT_REF,
    config: { label: t('inhalt.cockpitUebersicht'), scope: 'app', days: TAGE },
    dataSource: null,
  };
  const verlauf: CrudElementSpec = {
    elementType: 'chart',
    refName: 'verlauf',
    config: {
      title: t('inhalt.cockpitVerlauf'),
      chartType: 'bar',
      labelColumn: 'day',
      datasetColumns: [
        { field: 'runs', label: t('inhalt.cockpitVerlaufLaeufe') },
        { field: 'errors', label: t('inhalt.cockpitVerlaufFehler') },
      ],
      options: { labelFormat: 'date' },
    },
    dataSource: { type: 'agent-metrics', metricsView: 'timeline', days: TAGE },
  };
  const liste: CrudElementSpec = {
    elementType: 'table',
    refName: 'laeufe',
    config: {
      title: t('inhalt.cockpitListe'),
      columns: [
        {
          field: 'started_at',
          title: t('inhalt.cockpitSpalteBeginn'),
          formatter: { type: 'datetime', params: {} },
        },
        { field: 'agent', title: t('inhalt.cockpitSpalteAgent') },
        { field: 'status', title: t('inhalt.cockpitSpalteStatus') },
        // From here on the columns yield on a narrow screen (higher = earlier); the row shows
        // them when expanded.
        { field: 'question', title: t('inhalt.cockpitSpalteFrage'), responsivePriority: 1 },
        {
          field: 'approvals_pending',
          title: t('inhalt.cockpitSpalteFreigaben'),
          responsivePriority: 2,
        },
        {
          field: 'cost',
          title: t('inhalt.cockpitSpalteKosten'),
          // A run costs fractions of a cent — two decimals would show "0,00 €" for all of them.
          formatter: { type: 'money', params: { precision: 4 } },
          responsivePriority: 3,
        },
        { field: 'tool_calls', title: t('inhalt.cockpitSpalteWerkzeuge'), responsivePriority: 4 },
        { field: 'trigger', title: t('inhalt.cockpitSpalteAusloeser'), responsivePriority: 5 },
        { field: 'duration_ms', title: t('inhalt.cockpitSpalteDauer'), responsivePriority: 6 },
      ],
      options: {
        emptyText: t('inhalt.cockpitListeLeer'),
        responsive: true,
        // `pageSize` needs `pagination` spelled out — without it the editor reports the page size
        // as ineffective (found in the browser, not by the surface linters).
        pagination: true,
        pageSize: 10,
      },
    },
    // Without a selection the token is empty and the list shows every agent of the app; with one
    // it follows the tile that was clicked.
    dataSource: {
      type: 'agent-runs',
      agent: `\${page.elements.${COCKPIT_UEBERSICHT_REF}.value.agent}`,
      days: TAGE,
    },
  };

  // The overview takes the height of its tiles: one agent needs one row, twelve need four —
  // a fixed height left half the page empty under a single tile (seen on the live copy).
  const gestapelt: CrudLayout = {
    items: [
      { index: 0, x: 0, y: 0, w: 12, h: 1 },
      { index: 1, x: 0, y: 1, w: 12, h: 2 },
      { index: 2, x: 0, y: 3, w: 12, h: 3, fitContent: true },
      { index: 3, x: 0, y: 6, w: 12, h: 5 },
      { index: 4, x: 0, y: 11, w: 12, h: 7 },
    ],
  };
  return {
    meta,
    elements: [kopf, zahlen, uebersicht, verlauf, liste],
    layouts: {
      default: {
        items: [
          { index: 0, x: 0, y: 0, w: 12, h: 1 },
          { index: 1, x: 0, y: 1, w: 12, h: 2 },
          { index: 2, x: 0, y: 3, w: 12, h: 3, fitContent: true },
          // 4 + 8: a table needs at least eight columns (design linter, ADR 0089).
          { index: 3, x: 0, y: 6, w: 4, h: 7 },
          { index: 4, x: 4, y: 6, w: 8, h: 7 },
        ],
      },
      tablet: gestapelt,
      mobile: gestapelt,
    },
  };
}

export interface CockpitPageProposal {
  title: string;
  slug: string;
  /** Pages of this app that already carry the overview — offered for opening instead. */
  existing: Array<{ id: number; slug: string; title: string }>;
}

/** What the dialog shows before creating: title, a free address, and cockpits that exist. */
export async function proposeCockpitPage(
  appId: number,
  sprache: string = betriebsSprache()
): Promise<CockpitPageProposal> {
  const client = await pool.connect();
  try {
    const [taken, existing] = await Promise.all([
      takenSlugs(client, appId),
      client.query<{ id: number; slug: string; title: string | null }>(
        `SELECT DISTINCT p.id, p.slug, p.meta->>'title' AS title
           FROM app.application_page p
           JOIN app.application_page_element e ON e.page_id = p.id
          WHERE p.app_id = $1 AND p.is_active AND e.is_active
            AND e.element_type = 'agent-overview'
          ORDER BY p.id`,
        [appId]
      ),
    ]);
    return {
      title: text(sprache, 'inhalt.cockpitTitel'),
      slug: freeSlug(COCKPIT_SLUG, taken),
      existing: existing.rows.map((r) => ({ id: r.id, slug: r.slug, title: r.title ?? r.slug })),
    };
  } finally {
    client.release();
  }
}

/**
 * Creates the page in **one** transaction. Without an address it takes the first free one next
 * to `agenten`; an explicitly chosen one that is taken is a 409.
 */
export async function generateCockpitPage(
  appId: number,
  input: CockpitPageRequest & { sprache?: string } = {}
): Promise<{ pageId: number; slug: string }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      const taken = await takenSlugs(client, appId);
      if (input.slug && taken.has(input.slug)) throw slugTaken(input.slug);
      const slug = input.slug ?? freeSlug(COCKPIT_SLUG, taken);
      const spec = buildCockpitPage({
        ...(input.title ? { title: input.title } : {}),
        ...(input.showInMenu !== undefined ? { showInMenu: input.showInMenu } : {}),
        ...(input.sprache ? { sprache: input.sprache } : {}),
      });
      const pageId = await insertCrudPageSpec(client, appId, slug, spec);
      await client.query('COMMIT');
      return { pageId, slug };
    } catch (err) {
      await client.query('ROLLBACK');
      if ((err as { code?: unknown }).code === '23505') throw slugTaken(input.slug ?? COCKPIT_SLUG);
      throw err;
    }
  } finally {
    client.release();
  }
}
