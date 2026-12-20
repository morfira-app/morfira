/**
 * Errors of the protection trigger (ADR 0320, migration 211) as field findings. The database reports them with
 * its own codes and the details as JSON in `detail`:
 *
 * - `AK001` locked (“festgeschrieben”) — `{ recordKey, field, fields? }` (`fields` = what must not change;
 *   without `fields` the row was supposed to be deleted); with `parent`/`parentKey` the row belongs to a
 *   locked parent record (ADR 0501, migration 291) — a `parent_locked` finding on the reference field
 * - `AK002` to be retained — `{ recordKey?, keepUntil?, records?, resourceId? }`
 *
 * Without dependencies, because the record store **and** the general error handling need it: whoever
 * writes around the record store (console, action query, deletion concept) should get the same
 * information and not a server error.
 */
export interface ProtectionIssue {
  field?: string;
  code: 'locked' | 'locked_record' | 'retained' | 'parent_locked';
  message: string;
  bound?: string;
}

/**
 * Errors of the status chain (ADR 0406, `collection_ablauf`, migration 243): `AK003` with
 * `{ recordKey, field, from, to, allowed[] }` — a finding on the field with the allowed next values.
 */
export interface TransitionIssue {
  field?: string;
  code: 'transition';
  message: string;
  bound?: string;
  allowed?: string[];
}

export function isTransitionError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'AK003';
}

export function transitionIssues(err: unknown): TransitionIssue[] {
  if (!isTransitionError(err)) return [];
  const e = err as { message?: string; detail?: string };
  let d: { field?: unknown; from?: unknown; to?: unknown; allowed?: unknown } = {};
  try {
    d = e.detail ? (JSON.parse(e.detail) as typeof d) : {};
  } catch {
    d = {};
  }
  const allowed = Array.isArray(d.allowed)
    ? d.allowed.filter((x): x is string => typeof x === 'string')
    : [];
  return [
    {
      ...(typeof d.field === 'string' ? { field: d.field } : {}),
      code: 'transition',
      message: e.message ?? 'status change not allowed',
      // `bound` = the previous value (“from”) — the UI uses it to say from where it cannot go on.
      ...(typeof d.from === 'string' ? { bound: d.from } : {}),
      allowed,
    },
  ];
}

export function isProtectionError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'AK001' || code === 'AK002';
}

export function protectionIssues(err: unknown): ProtectionIssue[] {
  if (!isProtectionError(err)) return [];
  const e = err as { code: string; message?: string; detail?: string };
  let detail: { fields?: unknown; keepUntil?: unknown; parentKey?: unknown; field?: unknown } = {};
  try {
    detail = e.detail ? (JSON.parse(e.detail) as typeof detail) : {};
  } catch {
    detail = {};
  }
  const message = e.message ?? '';
  if (e.code === 'AK002') {
    return [
      {
        code: 'retained',
        message,
        ...(typeof detail.keepUntil === 'string' ? { bound: detail.keepUntil } : {}),
      },
    ];
  }
  if (typeof detail.parentKey === 'string') {
    return [
      {
        ...(typeof detail.field === 'string' ? { field: detail.field } : {}),
        code: 'parent_locked',
        message,
        bound: detail.parentKey,
      },
    ];
  }
  const fields = Array.isArray(detail.fields)
    ? detail.fields.filter((f): f is string => typeof f === 'string')
    : [];
  if (fields.length === 0) return [{ code: 'locked_record', message }];
  return fields.map((field) => ({ field, code: 'locked', message: `${field}: ${message}` }));
}
