/**
 * The anchor of a note to data of this instance (Knowledge expansion M4, ADR 0349; Core ADR-063).
 *
 * A note in Core belongs to an app, table, field or record if its
 * property `data_ref` says so — **every level written out** (spike V7: Core's filter knows no
 * prefix, but a list value matches if one entry fits). Whoever looks for knowledge about the table asks
 * `data_ref=app:dach/auftraege` and also finds the note about the field and the record.
 *
 * The name is the address, not an id: the id of an app is reassigned on import, the
 * short code travels along (V7), and a note stays readable. The price — renaming must carry the anchor
 * along — is borne by `anchor-follow.ts`.
 */

/** The property in the frontmatter of the note — the same as `ANCHOR_PROPERTY` in Core. */
export const ANCHOR_PROPERTY = 'data_ref';

/** What a note hangs on: a table, optionally a field or a record. */
export interface AnchorTarget {
  /** Short code of the app that owns the table. */
  slug: string;
  table: string;
  field?: string;
  recordKey?: string;
}

export const appAnchor = (slug: string): string => `app:${slug}`;
export const tableAnchor = (t: Pick<AnchorTarget, 'slug' | 'table'>): string =>
  `app:${t.slug}/${t.table}`;
export const fieldAnchor = (t: Pick<AnchorTarget, 'slug' | 'table'>, field: string): string =>
  `${tableAnchor(t)}/${field}`;
export const recordAnchor = (t: Pick<AnchorTarget, 'slug' | 'table'>, key: string): string =>
  `${tableAnchor(t)}#${key}`;

/** Which level an anchor means — read, not guessed. */
export type AnchorLevel = 'record' | 'field' | 'table';

/**
 * All anchors of a new note about `target`, from the app down to the most precise level. Field **and**
 * record at once does not exist: a note about the field applies to all records.
 */
export function anchorsFor(target: AnchorTarget): string[] {
  const out = [appAnchor(target.slug), tableAnchor(target)];
  if (target.recordKey) out.push(recordAnchor(target, target.recordKey));
  else if (target.field) out.push(fieldAnchor(target, target.field));
  return out;
}

/** A YAML block with the anchors — every value in quotes, `#` is otherwise tricky. */
export function anchorFrontmatter(anchors: string[]): string {
  const lines = anchors.map((a) => `  - ${JSON.stringify(a)}`);
  return `---\n${ANCHOR_PROPERTY}:\n${lines.join('\n')}\n---\n`;
}

/** The anchors that a note carries (`properties.data_ref`, list or single value). */
export function anchorsOf(properties: unknown): string[] {
  if (typeof properties !== 'object' || properties === null) return [];
  const raw = (properties as Record<string, unknown>)[ANCHOR_PROPERTY];
  const values = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  return values.map((v) => String(v).trim()).filter((v) => v.length > 0);
}

/**
 * How precisely a note hangs on `target`: on the record, on a field (which one) or only on the
 * table. `null` if it does not belong here — also if it hangs on a **different**
 * record of the same table: “Bäckerei Hahn: only mornings” does carry the table anchor,
 * but is no knowledge about the orders, and for the daycare order it would have no business being there.
 */
export function levelOf(
  properties: unknown,
  target: AnchorTarget
): { level: AnchorLevel; fields: string[] } | null {
  const anchors = anchorsOf(properties);
  const table = tableAnchor(target);
  if (target.recordKey && anchors.includes(recordAnchor(target, target.recordKey))) {
    return { level: 'record', fields: [] };
  }
  if (anchors.some((a) => a.startsWith(`${table}#`))) return null;
  const fields = anchors
    .filter((a) => a.startsWith(`${table}/`))
    .map((a) => a.slice(table.length + 1))
    .filter((f) => f.length > 0 && !f.includes('/'));
  if (fields.length > 0) return { level: 'field', fields };
  return anchors.includes(table) ? { level: 'table', fields: [] } : null;
}

/** An anchor, parsed. `null` means: no form that Core or Apps understand (Core ADR-063). */
export interface ParsedAnchor {
  slug: string;
  table?: string;
  field?: string;
  recordKey?: string;
}

const ANKER_FORM =
  /^app:([a-z0-9-]+)(?:\/([a-z][a-z0-9_]*)(?:\/([a-z][a-z0-9_]*)|#([^#\r\n]+))?)?$/;

/** Parses a value from `data_ref` — the same form that `anchorsFor` builds and Core checks. */
export function parseAnchor(value: string): ParsedAnchor | null {
  const m = ANKER_FORM.exec(value.trim());
  if (!m) return null;
  const [, slug, table, field, recordKey] = m;
  return {
    slug: slug!,
    ...(table ? { table } : {}),
    ...(field ? { field } : {}),
    ...(recordKey ? { recordKey } : {}),
  };
}
