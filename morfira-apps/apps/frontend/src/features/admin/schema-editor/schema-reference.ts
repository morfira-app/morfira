import type { RecordField } from '@morfira/zod-schemas';

/**
 * The delete rule of a reference (O2, ADR 0211) — shared by the dialog's field table and the
 * field form of the “Struktur” (structure) tab (ADR 0264). The database enforces it as a foreign key.
 */

export type Reference = NonNullable<RecordField['reference']>;

/** The four delete rules of a reference; `none` means: no foreign key (`enforce: false`). */
export const REFERENCE_RULES = ['restrict', 'set_null', 'cascade', 'none'] as const;

export function referenceRule(ref: RecordField['reference']): string {
  if (ref?.enforce === false) return 'none';
  return ref?.onDelete ?? 'restrict';
}

/** A reference with changed details — `undefined` removes the detail instead of emptying it. */
export function withReference(
  ref: RecordField['reference'],
  patch: { [K in keyof Reference]?: Reference[K] | undefined }
): Reference {
  const next: Record<string, unknown> = { collection: '', ...ref, ...patch };
  for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k];
  return next as Reference;
}

export function applyReferenceRule(ref: RecordField['reference'], rule: string): Reference {
  if (rule === 'none') return withReference(ref, { enforce: false, onDelete: undefined });
  // `restrict` is the default — it is not in the schema, so that existing schemas stay the same.
  return withReference(ref, {
    enforce: undefined,
    onDelete: rule === 'restrict' ? undefined : (rule as Reference['onDelete']),
  });
}
