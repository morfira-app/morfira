import type { BuilderProblem, PageProblemElement } from './builder-problems.js';

/**
 * Calendars that silently do not do what their setting promises (ADR 0308).
 *
 * Since ADR 0301–0307 the calendar has 18 properties, and several of them only work together. If
 * the second half is missing, the element reports nothing: the resource view falls back to the month,
 * the bars cannot be grabbed, a click opens nothing. Whoever builds — human or assistant — sees a
 * calendar that looks as if it worked. These rules therefore appear in the “Problems” panel, in
 * `check_app` and in the assistant's self-repair.
 *
 * Only **advisory** and only unambiguous cases: every rule names a situation in which the setting
 * surely has no effect — no questions of style.
 */

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** SQL without comments and string literals — so that `'record_key'` in text does not count as a column. */
function sqlOhneRauschen(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

/**
 * Does the query deliver the key of the records? `record_key` by name or a `*` suffice — both are a
 * hint, not proof (the test run costs a query, and the check runs on every keystroke). That is why
 * its absence is only a warning. Shared with the table (ADR 0228).
 */
export function sqlSelectsRecordKey(sql: string): boolean {
  const cleaned = sqlOhneRauschen(sql);
  return /\brecord_key\b/i.test(cleaned) || cleaned.includes('*');
}

/** The SQL query of a source — `null` for every other kind. */
function sqlQuelle(dataSource: unknown): { query: string; connectionId: unknown } | null {
  const ds = obj(dataSource);
  if (ds['type'] !== 'sql' && ds['type'] !== 'external') return null;
  return {
    query: text(ds['query']) || text(ds['connectionQuery']),
    connectionId: ds['connectionId'],
  };
}

/**
 * The calendar checks of a page. `extra` are further places that can receive an event (the page's
 * UI rules) — without them only what the elements themselves name counts.
 */
export function collectCalendarProblems(
  elements: PageProblemElement[],
  extra?: unknown
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  for (const el of elements) {
    if (el.type !== 'calendar') continue;
    const config = obj(el.config);
    const name = el.ref_name ?? el.type;
    const melde = (key: string, messageParams: Record<string, string> = {}) =>
      problems.push({
        id: `calendar:${key}:${el.id}${messageParams['option'] ? `:${messageParams['option']}` : ''}`,
        severity: 'warning',
        messageKey: `problems.${key}`,
        messageParams: { element: name, ...messageParams },
        targetId: el.id,
      });
    const ds = obj(el.dataSource);
    const sql = sqlQuelle(el.dataSource);

    // Resource view without a resource column: the calendar silently opens on the month.
    if (config['view'] === 'resources' && !text(config['resourceColumn'])) {
      melde('calendarResourcesWithoutColumn');
    }

    if (config['editable'] === true) {
      // Dragging without a target: with a table as source it is the target, otherwise one must be named.
      if (ds['type'] !== 'record' && !text(config['targetCollection'])) {
        melde('calendarDragWithoutTarget');
      }
      // Dragging writes via the record key — without it in the SQL every drag fails.
      if (sql && sql.query && !sqlSelectsRecordKey(sql.query)) {
        melde('calendarDragWithoutKey');
      }
    }

    // Loading by time range over an external connection: the server does not filter there (ADR 0307).
    if (config['loadVisibleRange'] === true && sql && sql.connectionId) {
      melde('calendarRangeOverConnection');
    }

    // A click sends an event that nothing on the page waits for: the click does nothing.
    const empfaenger = JSON.stringify([
      elements.filter((e) => e.id !== el.id).map((e) => [e.config, e.dataSource]),
      extra ?? null,
    ]);
    for (const key of ['onItemClick', 'onDayClick']) {
      const klick = obj(config[key]);
      const event = text(klick['eventName']);
      if (klick['type'] !== 'emit_event' || !event) continue;
      if (!empfaenger.includes(JSON.stringify(event))) {
        melde('calendarClickWithoutReceiver', { event, option: key });
      }
    }
  }
  return problems;
}
