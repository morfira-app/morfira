import type { DataModelReason } from '../../elements/table/add-row-check.js';
import type { DraftField, SchemaDraft } from './schema-draft.js';

/**
 * “Warum bin ich hier, und was jetzt?” (why am I here, and what now?) — the data model editor, opened from a finding of the
 * creation check of a table (ADR 0258), **pure**.
 *
 * The jump alone does not help: whoever lands here from “Pflichtangabe nicht erfassbar” (required entry cannot be captured) sees a
 * field table with ten columns and has to guess which of them is the answer. That is why the
 * **reason** travels along (`reason` in the URL), and here it says which steps resolve it — measured against the
 * **draft**: once the reason is resolved, the guide says “jetzt speichern” (save now) instead of continuing to
 * offer steps.
 */

export type SchemaFocusReason = DataModelReason;

export const SCHEMA_FOCUS_REASONS: readonly SchemaFocusReason[] = [
  'required',
  'key',
  'unique',
  'constant',
];

export interface SchemaFocus {
  field: string;
  reason: SchemaFocusReason;
}

/** Reads the reason from search parameters — unknown values silently open no guide. */
export function parseSchemaFocus(field: unknown, reason: unknown): SchemaFocus | null {
  if (typeof field !== 'string' || field === '') return null;
  if (typeof reason !== 'string') return null;
  const known = SCHEMA_FOCUS_REASONS.find((r) => r === reason);
  return known ? { field, reason: known } : null;
}

/**
 * A step of the guide:
 * - `autoValue`: the database assigns the value itself on creation (ADR 0259) — the recommended way
 *   for numbers, hence first; only for number and text
 * - `setDefault`: enter a default value (focus on the field) — only where the data model knows
 *   one and the field does not have to be unique
 * - `dropRequired` / `dropUnique` / `dropKey`: take back the promise
 * - `capture`: back to the page, capture the column on creation (hint, no button)
 */
export type SchemaFocusStep =
  | 'autoValue'
  | 'setDefault'
  | 'dropRequired'
  | 'dropUnique'
  | 'dropKey'
  | 'capture';

export interface SchemaFocusGuide {
  field: DraftField | null;
  /** Is the reason resolved in the draft? Then only saving remains. */
  resolved: boolean;
  steps: SchemaFocusStep[];
}

/** Field types for which the editor offers a default value (not choice and reference). */
const DEFAULTABLE = new Set(['text', 'number', 'boolean', 'date', 'datetime']);

/** Field types that can carry an auto value (ADR 0259). */
const AUTOABLE = new Set(['text', 'number']);

function hasDefault(f: DraftField): boolean {
  return f.default !== undefined && f.default !== '';
}

export function schemaFocusGuide(draft: SchemaDraft, focus: SchemaFocus): SchemaFocusGuide {
  const field = draft.fields.find((f) => f.name.trim() === focus.field) ?? null;
  if (!field) return { field: null, resolved: false, steps: [] };

  const isKey = draft.keyField === focus.field;
  const mustBeUnique = isKey || field.unique === true;
  const canDefault = DEFAULTABLE.has(field.type) && !mustBeUnique && !field.auto;
  const hasAuto = field.auto !== undefined;
  // Already automatic: the step is done and is not offered again.
  const auto: SchemaFocusStep[] = AUTOABLE.has(field.type) && !hasAuto ? ['autoValue'] : [];

  switch (focus.reason) {
    case 'required':
      return {
        field,
        resolved: !field.required || hasDefault(field) || hasAuto,
        steps: [
          ...auto,
          ...(canDefault ? (['setDefault'] as const) : []),
          'dropRequired',
          'capture',
        ],
      };
    case 'key':
      return {
        field,
        resolved: (!isKey && !field.required) || hasAuto,
        steps: [
          ...auto,
          'dropKey',
          ...(field.required ? (['dropRequired'] as const) : []),
          'capture',
        ],
      };
    case 'unique':
      return {
        field,
        resolved: !mustBeUnique || hasAuto,
        steps: [...auto, 'dropUnique', 'capture'],
      };
    case 'constant':
      // The page sends a fixed value — automatic only helps once it stops doing that; so it is solved
      // in the data model only without uniqueness.
      return {
        field,
        resolved: !mustBeUnique,
        steps: [
          ...auto,
          ...(isKey ? (['dropKey'] as const) : (['dropUnique'] as const)),
          'capture',
        ],
      };
  }
}

/** Execute the step in the draft — `setDefault` and `capture` change nothing (focus or hint). */
export function applySchemaFocusStep(
  draft: SchemaDraft,
  focus: SchemaFocus,
  step: SchemaFocusStep
): SchemaDraft {
  const patch = (p: Partial<DraftField>): SchemaDraft => ({
    ...draft,
    fields: draft.fields.map((f) =>
      f.name.trim() === focus.field ? { ...f, ...p, origin: 'manual' } : f
    ),
  });
  switch (step) {
    case 'autoValue':
      // A fixed default value and an auto value are mutually exclusive.
      return patch({ auto: { kind: 'sequence' }, default: undefined });
    case 'dropRequired':
      return patch({ required: false });
    case 'dropUnique':
      return patch({ unique: false });
    case 'dropKey':
      return { ...draft, keyField: draft.keyField === focus.field ? '' : draft.keyField };
    case 'setDefault':
    case 'capture':
      return draft;
  }
}
