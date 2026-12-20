import type { RecordField, RecordFieldType } from '@morfira/zod-schemas';

/**
 * Field type registry of the record store (data model assistant, phase 4 — seam refactoring before
 * the reference type).
 *
 * Until now the value check was a `switch (field.type)` in the middle of the write path — exactly
 * the anti-pattern that the coding rules for engine cores forbid, and the reason why every new
 * field type would have touched the core. A field type is now a **registry entry**: contract,
 * `registerRecordFieldType`, dispatch. The core (`record-schema.ts`) no longer knows a single type
 * by name.
 *
 * **The first cut registers the six existing types unchanged** — a pure refactoring without a
 * change in behavior, secured by the existing tests. New types come only after that.
 */

/**
 * `code` is **optional and additive**: a field type that names it makes its error case
 * translatable (the UI shows a German sentence instead of the English API message); a
 * foreign type without a code stays valid and only returns `error`. Without this separation the
 * UI would have to pass English texts through or pattern-match on them — both break with the next
 * change of wording.
 */
export type CoerceResult =
  | { ok: true; value: unknown }
  | {
      ok: false;
      error: string;
      code?: string;
      /**
       * The allowed values if the type knows a closed list (`select`). Without it the user was
       * faced with „nicht in der Auswahlliste" (not in the option list) and had to guess what is in it (ADR 0266).
       */
      allowed?: string[];
    };

export interface RecordFieldTypeHandler {
  /**
   * Checks and normalizes **one** value. The return value is what gets stored — the error
   * message ends up collected in the `RecordValidationError` of the write path.
   *
   * `field` travels along because some types draw their rule from the field declaration (`select`
   * from `options`) and because the field name belongs in every message.
   */
  coerce(value: unknown, field: RecordField): CoerceResult;
}

const handlers = new Map<string, RecordFieldTypeHandler>();

/**
 * Registers a field type. The type is typed as `RecordFieldType` — the Zod union remains
 * the single truth about the **set** of types; whoever offers a new one extends it there first
 * (guard: `field-type-registry.test.ts`).
 */
export function registerRecordFieldType(
  type: RecordFieldType,
  handler: RecordFieldTypeHandler
): void {
  handlers.set(type, handler);
}

/** Handler of a type — `undefined` if none is registered. */
export function getRecordFieldType(type: string): RecordFieldTypeHandler | undefined {
  return handlers.get(type);
}

/** All registered type keys (for consistency guards and diagnostics). */
export function listRecordFieldTypes(): string[] {
  return [...handlers.keys()].sort();
}
