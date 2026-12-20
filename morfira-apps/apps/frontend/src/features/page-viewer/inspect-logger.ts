/* eslint-disable no-console */
import type { ContextTree, ElementDebug, PageElement } from '@morfira/types';
import { getTraceSnapshot, subscribeTrace } from '../../stores/page-trace.js';

/**
 * Diagnostic logger for the runtime inspection mode (admin gear, see ElementWrapper /
 * AppShell). As long as the mode is active, the page viewer outputs here, structured, to the
 * browser console what helps with troubleshooting: the passed context variables, the
 * SQL actually executed incl. bound `$n` values (delivered by the backend only for admins via
 * `?debug=1`), the resolved data rows and every granular reload.
 *
 * Deliberately the **only** module with a `console.*` exception (coding rule 24): the logging is an
 * encapsulated admin diagnostic tool, not a production code path, and `console.group`/`table` give
 * the overview needed for troubleshooting.
 */

const PREFIX = '%c🔍 Morfira Inspect';
const STYLE = 'color:#2563eb;font-weight:bold';

/** An element ID → ref name mapping for readable output. */
function refMap(elements: PageElement[]): Map<number, string> {
  const map = new Map<number, string>();
  for (const el of elements) {
    map.set(el.id, el.ref_name ?? `#${el.id} (${el.element_type})`);
  }
  return map;
}

/** Logs the debug rows (SQL + bindings + duration + rows + errors) as a table + detail groups. */
function logDebugRows(debug: ElementDebug[], refs: Map<number, string>): void {
  if (debug.length === 0) {
    console.log('Keine datengetriebenen Elemente (keine SQL ausgeführt).');
    return;
  }
  console.table(
    debug.map((d) => ({
      Element: refs.get(d.elementId) ?? `#${d.elementId}`,
      Typ: d.elementType,
      'Dauer (ms)': d.durationMs,
      Zeilen: d.rowCount ?? '—',
      Fehler: d.error ?? '',
    }))
  );
  for (const d of debug) {
    const label = refs.get(d.elementId) ?? `#${d.elementId}`;
    console.groupCollapsed(`SQL · ${label} (${d.durationMs} ms)`);
    console.log(d.text);
    if (d.values.length > 0) console.log('Gebundene Werte ($n):', d.values);
    if (d.error) console.error('Fehler:', d.error);
    console.groupEnd();
  }
}

/** Logs the resolved data rows per element (id → ref name, row count + data). */
function logResolvedData(data: Record<number, unknown[]>, refs: Map<number, string>): void {
  const entries = Object.entries(data);
  if (entries.length === 0) {
    console.log('Keine aufgelösten Daten.');
    return;
  }
  for (const [id, rows] of entries) {
    const label = refs.get(Number(id)) ?? `#${id}`;
    console.groupCollapsed(`Daten · ${label} (${rows.length} Zeilen)`);
    console.log(rows);
    console.groupEnd();
  }
}

interface PageLoadInfo {
  pageSlug: string;
  contextTree: ContextTree;
  elements: PageElement[];
  initialData: Record<number, unknown[]>;
  debug?: ElementDebug[];
}

/** Full dump on (re)loading a page in inspection mode. */
export function logPageLoad({
  pageSlug,
  contextTree,
  elements,
  initialData,
  debug,
}: PageLoadInfo): void {
  const refs = refMap(elements);
  console.group(`${PREFIX}%c — Seite geladen: ${pageSlug}`, STYLE, 'color:inherit');

  console.groupCollapsed('📦 Variablen (Context-Scopes)');
  console.log('params:', contextTree.params);
  console.log('page:', contextTree.page);
  console.log('user:', contextTree.user);
  console.log('app:', contextTree.app);
  console.log('flow:', contextTree.flow);
  console.log('sys:', contextTree.sys);
  console.log('vars:', contextTree.vars ?? '(keine)');
  console.groupEnd();

  console.groupCollapsed('🗄️ Datenquellen / ausgeführte SQL');
  if (debug) {
    logDebugRows(debug, refs);
  } else {
    console.log(
      'Kein SQL-Debug verfügbar (nur für Admins via ?debug=1 — Inspektionsmodus liefert es automatisch).'
    );
  }
  console.groupEnd();

  console.groupCollapsed('📊 Aufgelöste Daten');
  logResolvedData(initialData, refs);
  console.groupEnd();

  console.groupEnd();
}

interface ReloadInfo {
  pageSlug: string;
  elementIds: number[];
  elements: PageElement[];
  data: Record<number, unknown[]>;
  debug?: ElementDebug[];
}

/** Dump on a granular reload (dependency graph / auto-refresh) in inspection mode. */
export function logReload({ pageSlug, elementIds, elements, data, debug }: ReloadInfo): void {
  const refs = refMap(elements);
  const labels = elementIds.map((id) => refs.get(id) ?? `#${id}`);
  console.group(`${PREFIX}%c — Reload (${pageSlug}): ${labels.join(', ')}`, STYLE, 'color:inherit');

  if (debug) {
    console.groupCollapsed('🗄️ Ausgeführte SQL');
    logDebugRows(debug, refs);
    console.groupEnd();
  }

  console.groupCollapsed('📊 Neu aufgelöste Daten');
  logResolvedData(data, refs);
  console.groupEnd();

  console.groupEnd();
}

/**
 * The console output of the **trace** (E5, ADR 0141): a subscriber of the ring buffer, not a second
 * data path. As long as inspection mode is running, every new entry appears as one line —
 * developers thereby keep their familiar view without there being a collection point of its own.
 *
 * The big dump above (`logPageLoad`) stays alongside and **cannot** be a subscriber: it
 * shows data rows, and the trace by promise carries none (`page-trace.ts`). Both live in this
 * one file so that the `console.*` exception (coding rule 24) stays with one module.
 */
export function attachTraceConsole(): () => void {
  let zuletzt = 0;
  const drucke = () => {
    for (const e of getTraceSnapshot()) {
      if (e.id <= zuletzt) continue;
      zuletzt = e.id;
      const dauer = e.durationMs === undefined ? '' : ` (${e.durationMs} ms)`;
      const zeile = `${PREFIX}%c ${e.kind}${e.ref ? ` · ${e.ref}` : ''} — ${e.detail}${dauer}`;
      if (e.status === 'error') console.warn(zeile, STYLE, 'color:inherit');
      else console.log(zeile, STYLE, 'color:inherit');
    }
  };
  drucke();
  return subscribeTrace(drucke);
}
