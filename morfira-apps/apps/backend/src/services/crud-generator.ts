/**
 * Auto-CRUD generator (A2, ADR 0261): derives a finished working page from a table's data
 * model — pure and deterministic (no DB access); `crud-generator-persist.ts`
 * writes the result as page, elements and layouts.
 *
 * **The table is the tool.** Since ADR 0070/0071/0200 it creates on its own, edits in the
 * cell and deletes through standard actions — all on the action-free, validated record path. The
 * generator therefore creates **no** actions of its own and no hidden edit pages
 * any more; before, every click left behind a delete action and a second page (ADR 0261).
 *
 * Three designs (`CrudForm`):
 * - `list` — everything in the list: new row as a draft row, editing in the cell, deleting.
 * - `dialog` — like `list`, "Neu" (new) opens a window (calmer with many fields).
 * - `master-detail` — list on the left for selecting, a form on the right: without a selection it creates, with a
 *   selection it edits and deletes (selection as data source, ADR 0072).
 */

import { vorgabeRangfolge, type RangSpalte } from '@morfira/builder-shared';
import type { CrudForm, RecordField } from '@morfira/zod-schemas';
import { deriveColumns, showsReferenceLabel } from './records/column-derive.js';
import { betriebsSprache, text } from './texte/index.js';

/**
 * Up to this many columns none yields — they also fit on a tablet. Above that **every** column
 * except the first gets a rank (GL11, ADR 0501). Before (ADR 0496), only the columns from the
 * eighth on yielded, the first seven always stayed: customers (11 columns) ran 706 px wide on the tablet, although
 * the list carried "responsive". The rank comes from the same rule as the runtime default
 * (`vorgabeRangfolge`, builder-shared): naming and editable columns stay, identifiers and
 * address parts yield first.
 */
export const CRUD_SPALTEN_IMMER = 3;
/**
 * The empty text of a generated list (ADR 0496): without it "Keine Daten" (no data) stood there, and the linter reported
 * every generated page immediately (`design.feinschliff #4`). The generator does not know the table's purpose,
 * only its title — hence a sentence that is true for every list. In the language of the person who
 * builds (Mehrsprachigkeit AP5): from then on it is content of the app like anything they typed.
 */
export function crudLeertext(title: string, sprache: string = betriebsSprache()): string {
  return text(sprache, 'inhalt.crudLeer', { titel: title });
}

/**
 * More than {@link CRUD_SPALTEN_IMMER} columns: each except the first gets its rank (higher number =
 * dropped earlier). On a wide screen all are shown as soon as they fit; what yields is shown by the row
 * when expanded. Pure.
 */
function mitWeichenden(columns: unknown[]): { columns: unknown[]; responsive: boolean } {
  if (columns.length <= CRUD_SPALTEN_IMMER) return { columns, responsive: false };
  const rang = vorgabeRangfolge(columns as RangSpalte[]);
  return {
    columns: columns.map((c) => {
      const r = rang[(c as RangSpalte).field];
      return r === undefined ? c : { ...(c as Record<string, unknown>), responsivePriority: r };
    }),
    responsive: true,
  };
}

/** Ref names of the generated elements — speaking, because they appear in tokens. */
export const CRUD_LIST_REF = 'liste';
export const CRUD_DETAIL_REF = 'details';

export interface CrudElementSpec {
  elementType: string;
  refName: string;
  config: Record<string, unknown>;
  dataSource: Record<string, unknown> | null;
}

/** A grid slot; `index` points into `CrudPageSpec.elements` (the identifiers only exist when writing). */
export interface CrudLayoutItem {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fillY?: true;
  /** The slot takes the height of its content (`h` is then the minimum) — for tiles and cards. */
  fitContent?: true;
}

export interface CrudLayout {
  items: CrudLayoutItem[];
  /** `viewport` = work surface: the list fills the window and scrolls within itself (ADR 0187). */
  fit?: 'viewport';
}

export type CrudBreakpoint = 'default' | 'tablet' | 'mobile';

export interface CrudPageSpec {
  meta: Record<string, unknown>;
  elements: CrudElementSpec[];
  layouts: Record<CrudBreakpoint, CrudLayout>;
}

export interface CrudPageOptions {
  form?: CrudForm;
  title?: string;
  showInMenu?: boolean;
  /** Menu icon `boxicons:<name>` — checked by the caller (ADR 0480/0491). */
  icon?: string;
  keyField?: string;
  /** Language of the texts the generator writes (empty text, form title) — the builder's. */
  sprache?: string;
}

/**
 * Suggested page title from the table name: `ip_adressen` → "Ip adressen". Not a
 * replacement for a maintained title — the dialog displays it for overwriting.
 */
export function crudTitle(collection: string): string {
  const words = collection.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Address suggestion without a timestamp: `ip_adressen` → `ip-adressen`. */
export function crudSlugBase(collection: string): string {
  const slug = collection
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'liste';
}

/** The first free address: `basis`, otherwise `basis-2`, `basis-3` … */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Builds the page in the chosen design (default `list`). */
export function buildCrudPage(
  collection: string,
  fields: unknown,
  opts: CrudPageOptions = {}
): CrudPageSpec {
  const form = opts.form ?? 'list';
  const title = opts.title?.trim() || crudTitle(collection);
  const meta: Record<string, unknown> = { title, pageType: 'standard' };
  if (opts.showInMenu === false) meta['showInMenu'] = false;
  if (opts.icon) meta['icon'] = opts.icon;

  // Columns from the data model: title, filter type, format and edit default (ADR 0080/0200).
  // A key field is not needed for that — the standard actions address via `record_key`,
  // which every row of a `record` source brings along. The key field only makes itself
  // editable "only on creation".
  const declared = schemaFields(fields);
  const { columns, responsive } = mitWeichenden(
    deriveColumns(declared, { keyField: opts.keyField })
  );
  // Without an empty text and with delete as a red row button, the UI linter (ADR 0486) reported
  // every generated page immediately — the generator now builds what the guide demands (ADR 0496).
  const listOptions: Record<string, unknown> = {
    emptyText: crudLeertext(title, opts.sprache),
    ...(responsive ? { responsive: true } : {}),
  };
  const source = { type: 'record', collection };
  // A reference column shows `<field>_label` (column-derive) — the value is only created by the resolution of
  // the relations. Without it the "Kunde" (customer) column stayed empty on every generated page (finding D16).
  // Only the list: the form edits the foreign keys itself and needs no labels.
  const listSource = declared.some(showsReferenceLabel)
    ? { ...source, resolveReferences: true }
    : source;

  if (form === 'master-detail') {
    return masterDetail(collection, meta, columns, listSource, source, listOptions, opts.sprache);
  }

  const list: CrudElementSpec = {
    elementType: 'table',
    refName: CRUD_LIST_REF,
    config: {
      columns,
      options: {
        ...listOptions,
        // Editing happens in the cell — the row itself is the work step. Delete sits beside it
        // only as an icon (`design.feinschliff #6`), not as a red button with text in every row.
        rowActions: [{ type: 'run_action', builtin: 'record_delete', iconOnly: true }],
        editing: {
          // Inline edit via the standard action, not via a generated `upsert_record` action:
          // there the token is replaced first and THEN parsed as JSON — a cell value with `"` breaks
          // the action, `C:\temp` is silently corrupted (spike V4, ADR 0080).
          saveBuiltin: 'record_save_cell',
          addRow: { mode: form === 'dialog' ? 'dialog' : 'inline', builtin: 'record_create' },
        },
      },
    },
    dataSource: listSource,
  };
  const full: CrudLayout = { items: [{ index: 0, x: 0, y: 0, w: 12, h: 8, fillY: true }] };
  return {
    meta,
    elements: [list],
    // Desktop and tablet as a work surface: the list takes the window and scrolls within itself. On
    // the phone the page stays a scroll — there the work surface squeezed everything together.
    layouts: {
      default: { ...full, fit: 'viewport' },
      tablet: { ...full, fit: 'viewport' },
      mobile: full,
    },
  };
}

function masterDetail(
  collection: string,
  meta: Record<string, unknown>,
  columns: unknown[],
  listSource: Record<string, unknown>,
  source: Record<string, unknown>,
  listOptions: Record<string, unknown>,
  sprache: string = betriebsSprache()
): CrudPageSpec {
  // The list does not write here itself: editing happens in the form beside it. Two write paths
  // for the same row on one page would be two states overtaking each other.
  const readOnlyColumns = (columns as Array<Record<string, unknown>>).map(
    ({ edit: _edit, ...col }) => col
  );
  const list: CrudElementSpec = {
    elementType: 'table',
    refName: CRUD_LIST_REF,
    config: { columns: readOnlyColumns, options: { ...listOptions, selectable: 'single' } },
    dataSource: listSource,
  };
  const detail: CrudElementSpec = {
    elementType: 'record-form',
    refName: CRUD_DETAIL_REF,
    // No `fields`: the form generates them from the data model (ADR 0030) — passed along, they
    // would be a second field truth that drifts on the next schema change.
    config: {
      collection,
      title: text(sprache, 'inhalt.crudDetails'),
      allowDelete: true,
      clearOnSuccess: true,
      reloadRefs: [CRUD_LIST_REF],
    },
    // Without a selection the token stays empty, the source returns nothing, and the form creates;
    // with a selection it loads exactly this row and edits it (`record_key`, ADR 0137).
    dataSource: {
      ...source,
      where: [
        {
          field: 'record_key',
          op: 'eq',
          value: `\${page.elements.${CRUD_LIST_REF}.value.record_key}`,
        },
      ],
    },
  };
  const stacked: CrudLayout = {
    items: [
      { index: 0, x: 0, y: 0, w: 12, h: 7 },
      { index: 1, x: 0, y: 7, w: 12, h: 7 },
    ],
  };
  return {
    meta,
    elements: [list, detail],
    layouts: {
      // 8 + 4: a table needs at least eight columns (design linter, ADR 0089); the
      // form scrolls in its column if it has more fields than space.
      default: {
        items: [
          { index: 0, x: 0, y: 0, w: 8, h: 8, fillY: true },
          { index: 1, x: 8, y: 0, w: 4, h: 8, fillY: true },
        ],
        fit: 'viewport',
      },
      tablet: stacked,
      mobile: stacked,
    },
  };
}

/** The raw schema fields as `RecordField` — only those that have a name and a type. */
function schemaFields(fields: unknown): RecordField[] {
  if (!Array.isArray(fields)) return [];
  return (fields as Array<Record<string, unknown>>).filter(
    (f): f is RecordField => typeof f['name'] === 'string' && typeof f['type'] === 'string'
  );
}
