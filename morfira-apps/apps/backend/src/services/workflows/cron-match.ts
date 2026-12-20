/**
 * Pure 5-field cron matcher (calendar-based workflow scheduling, C2). Standard Vixie syntax:
 *   minute(0-59) hour(0-23) day-of-month(1-31) month(1-12) weekday(0-6, 0=Sun)
 * per field: asterisk, step (asterisk or range, followed by slash+n), ranges `a-b`,
 * lists `a,b,c` and single values.
 * Kept apart from the scheduler (`triggers.ts`) so that the due logic stays purely unit-testable
 * (no setInterval/DB). The time base is the passed `Date` in **server-local** time — a
 * TZ conversion is deliberately not included in v1 (deployment TZ = cron TZ).
 *
 * Day-of-month + weekday follow Vixie semantics: if **both** are restricted (≠ `*`),
 * the day matches if **either** of them fits (OR); if only one is restricted, it applies alone.
 */

interface CronFields {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

/** Parses a single cron field into the set of allowed values; throws on invalid syntax. */
function parseField(raw: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of raw.split(',')) {
    if (part.length === 0) throw new Error(`empty cron part in "${raw}"`);
    const [rangePart = '', stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) throw new Error(`bad cron step "${part}"`);
    let lo: number;
    let hi: number;
    if (rangePart === '*') {
      lo = min;
      hi = max;
    } else if (rangePart.includes('-')) {
      const [a = '', b = ''] = rangePart.split('-');
      lo = Number(a);
      hi = Number(b);
    } else {
      lo = Number(rangePart);
      hi = lo;
    }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) {
      throw new Error(`bad cron range "${part}" for [${min},${max}]`);
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

/** Parses a 5-field cron expression; throws on a wrong field count or invalid field syntax. */
export function parseCron(expr: string): CronFields {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron must have 5 fields, got ${parts.length}`);
  const [m = '', h = '', domF = '', monF = '', dowF = ''] = parts;
  return {
    minute: parseField(m, 0, 59),
    hour: parseField(h, 0, 23),
    dom: parseField(domF, 1, 31),
    month: parseField(monF, 1, 12),
    dow: parseField(dowF, 0, 6),
    domRestricted: domF !== '*',
    dowRestricted: dowF !== '*',
  };
}

/** True if `expr` is a syntactically valid 5-field cron expression (for schema validation). */
export function isValidCron(expr: string): boolean {
  try {
    parseCron(expr);
    return true;
  } catch {
    return false;
  }
}

/** True if `expr` matches the minute of `date` (server-local). Invalid expressions → false. */
export function cronMatches(expr: string, date: Date): boolean {
  let f: CronFields;
  try {
    f = parseCron(expr);
  } catch {
    return false;
  }
  if (!f.minute.has(date.getMinutes())) return false;
  if (!f.hour.has(date.getHours())) return false;
  if (!f.month.has(date.getMonth() + 1)) return false;

  const domOk = f.dom.has(date.getDate());
  const dowOk = f.dow.has(date.getDay());
  if (f.domRestricted && f.dowRestricted) return domOk || dowOk;
  if (f.domRestricted) return domOk;
  if (f.dowRestricted) return dowOk;
  return true;
}
