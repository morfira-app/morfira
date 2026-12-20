import { inspectViewSource, type ViewInspection } from '@morfira/builder-shared';
import type { DataSource } from '@morfira/types';
import { pool } from '../../db/pool.js';
import { feldSicht } from '../ai/app-sicht.js';
import { collectionMetaFields, type CollectionMetaRaw } from '../records/collection-meta.js';
import { istSichtbar, type Seitensicht } from '../seitenrecht/sichtbar.js';

/**
 * The view registry of the user assistant.
 *
 * The assistant reads the **form**, not the database: its toolbox consists of the
 * released data sources of existing elements, read through the hardened paging path with the
 * context of the asking user. That way it inherits the visibility boundaries of the form, instead of opening
 * a second, more generous door next to it.
 *
 * This module answers the preliminary question: **which view may be released at all?**
 * The check is mechanical and not left to discretion, because the failure cases are all
 * **silent** — at runtime they look like an empty or a complete result instead of
 * failing (measured in the spike):
 *
 *  - A token without a value (`${page.elements.x.value}` without an open page) stays as a literal.
 *    The query is then valid SQL against a string and returns **0 rows** —
 *    the assistant would answer “does not exist” instead of “cannot tell”.
 *  - Without a field list the column whitelist of the paging path has nothing to grip: a filter on an
 *    unknown field is **silently dropped** there, and the answer is the unfiltered
 *    total. Measured: 839 rows instead of 43.
 *
 * The check itself (`inspectViewSource`) lives in `@morfira/builder-shared`: the editor shows
 * the same blockers live while the admin sets the release. What remains here is what the database
 * needs — the candidate list of the administration and the runtime registry.
 */

/** An element with a data source, as it comes from the database. */
interface ViewRow {
  id: number;
  page_id: number;
  page_active: boolean;
  page_slug: string;
  page_meta: Record<string, unknown> | null;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown> | null;
  data_source: DataSource | null;
}

/**
 * The key under which the tool addresses the view. Descriptive instead of numeric, because a model
 * has to choose it: `<page>.<building block>`. Without a name the element identifier stays.
 */
export function viewKey(row: Pick<ViewRow, 'page_slug' | 'ref_name' | 'id'>): string {
  return `${row.page_slug}.${row.ref_name ?? `e${row.id}`}`;
}

/** A released view, as the registry hands it out. */
export interface ReleasedView {
  key: string;
  purpose: string;
  fields: string[];
  /** Fields over which no metric may be formed (ADR 0103). */
  personFields: string[];
  params: Array<{ token: string; label?: string }>;
  page: { id: number; slug: string; title?: string };
  elementId: number;
  elementType: string;
  /** Without server-side filtering the view can only be read in full (`api`). */
  filterPushdown: boolean;
  /**
   * The maintained meaning of the released fields (ADR 0245/0249) — only for `record` views,
   * whose fields are in the schema. Without it the assistant did not know that `S` means canceled
   * and does not count toward revenue; it stood only where it did not look.
   */
  fieldInfo?: Record<string, ViewFieldInfo>;
  /** The description of the table behind the view, if maintained. */
  tableDescription?: string;
}

/** What the assistant should know about a released field — meaning, no data. */
export interface ViewFieldInfo {
  type: string;
  label?: string;
  description?: string;
  unit?: string;
  synonyms?: string[];
  /** Allowed values — only if no value meanings name them anyway. */
  options?: string[];
  valueMeanings?: Record<string, string>;
}

/** A view in the admin overview — together with what stands in the way of its release. */
export interface ViewCandidate extends Omit<ReleasedView, 'purpose'> {
  purpose?: string;
  enabled: boolean;
  released: boolean;
  sourceType?: string;
  inspection: ViewInspection;
}

/**
 * A released view **with** its data source — what the `query_view` tool needs to
 * actually read it. Kept apart from `ReleasedView`, because the data source (queries, addresses,
 * access identifiers) is nothing that belongs outside.
 */
export interface ReleasedViewSource {
  view: ReleasedView;
  dataSource: DataSource;
  config: Record<string, unknown> | null;
  pageId: number;
  elementId: number;
  appId: number;
}

/**
 * Loads exactly **one** released view. Returns `null` if it does not exist, is not
 * released **or** a blocker is open — the caller should not be able to tell
 * whether a view is missing or blocked (the same restraint as with the MCP accesses, ADR 0042).
 */
export async function loadReleasedView(
  appId: number,
  key: string,
  sicht: Seitensicht
): Promise<ReleasedViewSource | null> {
  const row = (await angeboteneViewRows(appId, sicht)).find((r) => viewKey(r) === key);
  if (!row?.data_source) return null;
  const candidate = toCandidate(row);
  if (!candidate.released) return null;
  return {
    view: {
      key: candidate.key,
      purpose: candidate.purpose ?? '',
      fields: candidate.fields,
      personFields: candidate.personFields,
      params: candidate.params,
      page: candidate.page,
      elementId: candidate.elementId,
      elementType: candidate.elementType,
      filterPushdown: candidate.filterPushdown,
    },
    dataSource: row.data_source,
    config: row.config,
    pageId: row.page_id,
    elementId: row.id,
    appId,
  };
}

/**
 * The views the asking person is entitled to (ADR 0331): only from active pages that `sicht`
 * allows. A view carries its page — on a blocked page it does not exist for them.
 */
async function angeboteneViewRows(appId: number, sicht: Seitensicht): Promise<ViewRow[]> {
  return (await loadViewRows(appId)).filter((r) => r.page_active && istSichtbar(sicht, r.page_id));
}

async function loadViewRows(appId: number): Promise<ViewRow[]> {
  const { rows } = await pool.query<ViewRow>(
    `SELECT e.id, e.page_id, p.is_active AS page_active, p.slug AS page_slug, p.meta AS page_meta,
            e.element_type, e.ref_name, e.config, e.data_source
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
      WHERE e.app_id = $1 AND e.is_active = true AND e.data_source IS NOT NULL
      ORDER BY p.slug, e.sort_order, e.id`,
    [appId]
  );
  return rows;
}

function pageTitle(meta: Record<string, unknown> | null): string | undefined {
  const title = meta?.['title'];
  return typeof title === 'string' ? title : undefined;
}

function toCandidate(row: ViewRow): ViewCandidate {
  const inspection = inspectViewSource(row.data_source, row.config);
  const assistant = row.data_source?.assistant;
  const title = pageTitle(row.page_meta);
  return {
    key: viewKey(row),
    ...(assistant?.purpose ? { purpose: assistant.purpose } : {}),
    fields: inspection.fields,
    personFields: assistant?.personFields ?? [],
    params: assistant?.params ?? [],
    page: { id: row.page_id, slug: row.page_slug, ...(title ? { title } : {}) },
    elementId: row.id,
    elementType: row.element_type,
    filterPushdown: inspection.filterPushdown,
    enabled: !!assistant?.enabled,
    released: !!assistant?.enabled && inspection.blockers.length === 0,
    ...(row.data_source?.type ? { sourceType: row.data_source.type } : {}),
    inspection,
  };
}

/**
 * All view candidates of an app for the administration: what is released, what could be
 * released and what stands in the way of the release.
 */
export async function listViewCandidates(appId: number): Promise<ViewCandidate[]> {
  return (await loadViewRows(appId)).map(toCandidate);
}

/**
 * The released views of an app — the `list_views` tool. A switched-on
 * view with an open blocker does **not** appear: the assistant should not offer a view that
 * would silently deliver wrong results.
 */
export async function listReleasedViews(
  appId: number,
  sicht: Seitensicht
): Promise<ReleasedView[]> {
  const freigegeben = (await angeboteneViewRows(appId, sicht))
    .map((row) => ({ row, c: toCandidate(row) }))
    .filter(({ c }) => c.released);
  const bedeutung = await bedeutungJeTabelle(
    appId,
    freigegeben.map(({ row }) => recordCollection(row)).filter((x): x is string => !!x)
  );
  return freigegeben.map(({ row, c }) => {
    const {
      key,
      purpose,
      fields,
      personFields,
      params,
      page,
      elementId,
      elementType,
      filterPushdown,
    } = c;
    const tabelle = bedeutung.get(recordCollection(row) ?? '');
    const fieldInfo = tabelle ? feldInfo(tabelle.felder, fields) : undefined;
    return {
      key,
      purpose: purpose ?? '',
      fields,
      personFields,
      params,
      page,
      elementId,
      elementType,
      filterPushdown,
      ...(fieldInfo ? { fieldInfo } : {}),
      ...(tabelle?.beschreibung ? { tableDescription: tabelle.beschreibung } : {}),
    };
  });
}

/** The table behind a `record` view; other sources have no schema with meaning. */
function recordCollection(row: ViewRow): string | undefined {
  const ds = row.data_source as { type?: unknown; collection?: unknown } | null;
  return ds?.type === 'record' && typeof ds.collection === 'string' ? ds.collection : undefined;
}

interface TabellenBedeutung {
  felder: unknown;
  beschreibung?: string;
}

/** Schema and table description of the named tables — one query for all views. */
async function bedeutungJeTabelle(
  appId: number,
  tabellen: string[]
): Promise<Map<string, TabellenBedeutung>> {
  const out = new Map<string, TabellenBedeutung>();
  if (tabellen.length === 0) return out;
  const { rows } = await pool.query<{
    collection: string;
    fields: unknown;
    meta: CollectionMetaRaw;
  }>(
    `SELECT collection, fields, meta FROM app.application_record_schema
      WHERE app_id = $1 AND collection = ANY($2::text[])`,
    [appId, [...new Set(tabellen)]]
  );
  for (const r of rows) {
    if (typeof r.collection !== 'string') continue;
    const { description } = collectionMetaFields(r.meta);
    out.set(r.collection, {
      felder: r.fields,
      ...(description ? { beschreibung: description } : {}),
    });
  }
  return out;
}

/**
 * The meaning of the released fields **only**. What the view does not show it does not mention
 * either — the form remains the boundary, also for descriptions.
 */
function feldInfo(
  felder: unknown,
  freigegeben: string[]
): Record<string, ViewFieldInfo> | undefined {
  const out: Record<string, ViewFieldInfo> = {};
  for (const f of feldSicht(felder)) {
    if (!freigegeben.includes(f.name)) continue;
    out[f.name] = {
      type: f.type,
      ...(f.label ? { label: f.label } : {}),
      ...(f.description ? { description: f.description } : {}),
      ...(f.unit ? { unit: f.unit } : {}),
      ...(f.synonyms?.length ? { synonyms: f.synonyms } : {}),
      ...(f.valueMeanings
        ? { valueMeanings: f.valueMeanings }
        : f.options
          ? { options: f.options }
          : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
