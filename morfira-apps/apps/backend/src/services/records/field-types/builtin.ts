import { registerRecordFieldType } from './registry.js';
import { isoInOrtszeit } from '../locale-coerce.js';

/**
 * The field types that ship out of the box (ADR 0030). **Behavior unchanged** compared with the
 * previous `switch` in `record-schema.ts` — the refactoring was a pure seam change, and the
 * existing tests (`record-schema.test.ts`) are its guard.
 *
 * Registration by side-effect import (like the connector drivers and the data source types):
 * whoever imports `field-types/index.js` has the six types.
 */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Is the `YYYY-MM-DD` start a **calendar day**? (ADR 0174)
 *
 * The shape alone let `2024-13-45` through. That was not just ugly: the deletion concept casts the
 * value in the database, and a single such record made the policy fail every night. The runner has
 * since been hardened itself — we still check on write, because a date that does not exist also
 * contradicts every sort and every filter.
 * `Date.parse` does not help here: it silently rolls `2024-02-30` over to March 1.
 */
function isCalendarDate(s: string): boolean {
  const m = ISO_DATE_PREFIX_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

registerRecordFieldType('text', {
  coerce: (value) => ({ ok: true, value: String(value) }),
});

registerRecordFieldType('select', {
  coerce: (value, field) => {
    const s = String(value);
    // Without an option list `select` behaves like text — the list is the rule, not the type.
    if (field.options && field.options.length > 0 && !field.options.includes(s)) {
      return {
        ok: false,
        error: `${field.name}: '${s}' is not an allowed option`,
        code: 'not_an_option',
        allowed: field.options,
      };
    }
    return { ok: true, value: s };
  },
});

registerRecordFieldType('number', {
  coerce: (value, field) => {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) {
      return { ok: false, error: `${field.name}: not a number`, code: 'not_a_number' };
    }
    return { ok: true, value: n };
  },
});

registerRecordFieldType('boolean', {
  coerce: (value, field) => {
    if (typeof value === 'boolean') return { ok: true, value };
    // Case-insensitive like the schema suggestion (`schema-infer.ts`): SharePoint writes `TRUE`/`FALSE`,
    // and the suggestion considered that native while the write path rejected it (finding V2-B1).
    const s = typeof value === 'string' ? value.trim().toLowerCase() : value;
    if (s === 'true' || s === 1 || s === '1') return { ok: true, value: true };
    if (s === 'false' || s === 0 || s === '0') return { ok: true, value: false };
    return { ok: false, error: `${field.name}: not a boolean`, code: 'not_a_boolean' };
  },
});

registerRecordFieldType('date', {
  coerce: (value, field) => {
    const s = String(value);
    if (!ISO_DATE_RE.test(s) || !isCalendarDate(s)) {
      return { ok: false, error: `${field.name}: expected YYYY-MM-DD`, code: 'not_a_date' };
    }
    return { ok: true, value: s };
  },
});

registerRecordFieldType('datetime', {
  coerce: (value, field) => {
    const s = String(value);
    // If the value starts with a date, it must be a calendar day (see above) — `Date.parse` alone
    // would accept `2024-02-30T10:00`, Postgres would not.
    if (Number.isNaN(Date.parse(s)) || (ISO_DATE_PREFIX_RE.test(s) && !isCalendarDate(s))) {
      return { ok: false, error: `${field.name}: invalid datetime`, code: 'not_a_datetime' };
    }
    // Without an offset the time means a clock here (ADR 0408) — `datetime-local`, actions and the
    // assistant write it that way. The database would otherwise read it as UTC.
    return { ok: true, value: isoInOrtszeit(s) ?? s };
  },
});

/**
 * Reference to a record of another collection. What is stored is its `record_key` —
 * that is, a string, as `application_record.record_key` carries it.
 *
 * **Deliberately no existence check of the target.** It would be a database query in the middle of
 * a pure coercion function and thus a second way into the store, bypassing `writeRecord`;
 * besides, the record store would lose its tolerance toward ordering (importing an order list
 * before the customer list would reject every row). The value of the type lies in the
 * **selection** — the form offers existing records instead of making you type an ID.
 * Referential integrity is a separate step (delete warning, ADR addendum).
 */
registerRecordFieldType('reference', {
  coerce: (value, field) => {
    const s = String(value).trim();
    if (s === '') {
      return { ok: false, error: `${field.name}: empty reference`, code: 'empty_reference' };
    }
    return { ok: true, value: s };
  },
});
