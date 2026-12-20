import type { RecordField } from '@morfira/zod-schemas';
import type { SeedRecord } from './record-store.js';

/**
 * Map the columns of a file to the fields of the data model — **pure**.
 *
 * The reason is an import that looked like a file error and was not: an Excel list with
 * the header row `Nr,Titel,Kategorie` met a schema with the fields `nr`, `titel`,
 * `kategorie`. The file was read flawlessly (838 rows), but every value landed under
 * a key that the schema does not know — and because `nr` is a required field, the
 * write aborted with “nr: required”. The user would have had to rebuild their file to get it into
 * their own data model.
 *
 * The mapping is therefore **part of the import** and not manual work on the source. It is
 * suggested (field name, label, normalized form) and stays visibly correctable:
 * only the prefill is guessed, what is written is what stands in the UI.
 */

/** File column → field name in the data model. Empty target value = do not import the column. */
export type ColumnMapping = Record<string, string>;

/**
 * Comparison form of a name: case, spaces, hyphens and umlauts
 * cleared away. `Sortier-Bezeichnung` and `sortierbezeichnung` are thus the same — which they
 * obviously are to a human.
 */
export function normalizeColumnName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[\s.\-/]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Suggestion for the mapping. Four stages, descending by certainty: exact field name,
 * field name regardless of spelling, **label** of the field, normalized form.
 *
 * The label is the most effective stage and the reason why this usually fits right away:
 * a schema derived from the same list carries the column heading as `label` —
 * `Nr` is the label of `nr`.
 *
 * Each target is assigned at most **once**; a second column with the same match stays
 * unmapped instead of silently overwriting the first.
 */
export function suggestColumnMapping(
  sourceColumns: string[],
  schemaFields: RecordField[]
): ColumnMapping {
  const byExact = new Map<string, string>();
  const byLower = new Map<string, string>();
  const byLabel = new Map<string, string>();
  const byNormalized = new Map<string, string>();

  for (const field of schemaFields) {
    byExact.set(field.name, field.name);
    const lower = field.name.toLowerCase();
    if (!byLower.has(lower)) byLower.set(lower, field.name);
    if (field.label) {
      const label = field.label.trim().toLowerCase();
      if (label && !byLabel.has(label)) byLabel.set(label, field.name);
      const labelNorm = normalizeColumnName(field.label);
      if (labelNorm && !byNormalized.has(labelNorm)) byNormalized.set(labelNorm, field.name);
    }
    const norm = normalizeColumnName(field.name);
    if (norm) byNormalized.set(norm, field.name);
  }

  const mapping: ColumnMapping = {};
  const taken = new Set<string>();
  for (const column of sourceColumns) {
    const candidate =
      byExact.get(column) ??
      byLower.get(column.trim().toLowerCase()) ??
      byLabel.get(column.trim().toLowerCase()) ??
      byNormalized.get(normalizeColumnName(column));
    mapping[column] = candidate && !taken.has(candidate) ? candidate : '';
    if (candidate && !taken.has(candidate)) taken.add(candidate);
  }
  return mapping;
}

/**
 * Applies a mapping to the records read in.
 *
 * A column **without an entry** in the mapping travels along unchanged — the record store is
 * additive (unknown fields are saved), and a caller who only wants to rename one column
 * should not have to list all the others. An **empty** entry, by contrast, is an
 * explicit decision: leave the column out.
 */
export function applyColumnMapping(records: SeedRecord[], mapping: ColumnMapping): SeedRecord[] {
  const entries = Object.entries(mapping);
  if (entries.length === 0) return records;

  return records.map((rec) => {
    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rec.data)) {
      if (!Object.prototype.hasOwnProperty.call(mapping, key)) {
        data[key] = value;
        continue;
      }
      const target = mapping[key];
      if (!target) continue; // explicitly deselected
      data[target] = value;
    }
    return rec.recordKey === undefined ? { data } : { recordKey: rec.recordKey, data };
  });
}

/**
 * What is still wrong with a mapping — **before** anything is written.
 *
 * Exactly this check was missing: the preview showed the file's columns but never compared them with
 * the target table's data model. The user saw a flawless preview and got an error on
 * import that spoke of the file.
 */
export interface MappingCheck {
  /** Columns of the file without a target — they are not imported. */
  unmapped: string[];
  /** Required fields of the schema that have no source — every record would be rejected. */
  missingRequired: string[];
}

export function checkColumnMapping(
  sourceColumns: string[],
  mapping: ColumnMapping,
  schemaFields: RecordField[]
): MappingCheck {
  const targets = new Set(
    sourceColumns.map((c) => mapping[c] ?? '').filter((t): t is string => t.length > 0)
  );
  return {
    unmapped: sourceColumns.filter((c) => !(mapping[c] ?? '')),
    missingRequired: schemaFields
      .filter((f) => f.required === true && f.default === undefined && !targets.has(f.name))
      .map((f) => f.name),
  };
}
