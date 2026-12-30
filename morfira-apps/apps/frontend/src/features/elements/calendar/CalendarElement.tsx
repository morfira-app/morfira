import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  calendarLoadRange,
  calendarVisibleRange,
  instanceDayKey,
  rangeCovers,
  safeCssColor,
  type DayRange,
} from '@morfira/builder-shared';
import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import { useAkzentStelle } from '../akzent.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { executeElementAction } from '../element-action.js';
import { resolveRowTemplate } from '../table/formatters.js';
import EmptyState, { hasDataSource } from '../EmptyState.js';
import {
  addDays,
  buildMonthGrid,
  buildWeekGrid,
  calendarItems,
  isFreeColumn,
  isoWeekNumber,
  layoutResources,
  layoutWeeks,
  localDayKey,
  normalizeWorkdays,
  planMove,
  planResize,
  resourceColor,
  resourceKey,
  resourceRows,
  shiftDateValue,
  type CalendarDay,
  type CalendarItem,
  type PlannedRange,
  type WeekLayout,
} from './calendar-grid.js';
import { dayOfMonth, monthTitle, shortDay, weekdayNames } from './calendar-dates.js';
import { holidaysBetween, normalizeHolidayRegion, type HolidayKey } from './feiertage.js';

type CalendarView = 'month' | 'week' | 'resources';

/**
 * What a click triggers (ADR 0304) — the same form as the table's row click: go to an
 * address (`${row.feld}` from the row) or send an event, e.g. the `openEvent` of a
 * dialog; the row travels along as `payload`.
 */
interface CalendarClickDef {
  type?: 'navigate' | 'emit_event';
  url?: string;
  eventName?: string;
}

interface CalendarConfig {
  dateColumn?: string;
  /** End of the period (ADR 0301) — without it every appointment is single-day. */
  endColumn?: string;
  titleColumn?: string;
  colorColumn?: string;
  /** Working days as ISO weekdays; days off are skipped by a bar (ADR 0301). */
  workdays?: unknown;
  /**
   * Statutory holidays (ADR 0306): `DE` = nationwide, otherwise a state (`BY`, `NW` …). They are
   * marked and named; with working days they are off like the weekend.
   */
  holidayRegion?: string;
  /**
   * Load only appointments that reach into the visible period (ADR 0307) — instead of all rows, of
   * which a `record` source delivers only the first 1000. The server filters; the calendar reloads
   * when paging as soon as it leaves the loaded range.
   */
  loadVisibleRange?: boolean;
  /** View on opening (ADR 0303): month (default), week or resources. */
  view?: CalendarView;
  /** Column whose value is the resource — crew, employee, device (ADR 0303). */
  resourceColumn?: string;
  /** Table of the data model whose field `resourceColumn` names the resources as selection values. */
  resourceCollection?: string;
  /** Color per resource: `{ "Kolonne 1": "#2563eb" }` — otherwise a fixed palette. */
  resourceColors?: Record<string, unknown>;
  /** Click on an appointment (ADR 0304); the row is additionally reported as the element's value. */
  onItemClick?: CalendarClickDef;
  /**
   * Click on a day (ADR 0304): reports a new row with day (start and end) and, in the
   * resource view, resource — a form creates with it prefilled.
   */
  onDayClick?: CalendarClickDef;
  /**
   * Move appointments by dragging, drag the end and — in the resource view — give them to another
   * resource (ADR 0305). Writing goes via the record path as in the table.
   */
  editable?: boolean;
  /** Target for a source that is not a data-model table (SQL): like “Schreibt in Tabelle” (writes to table). */
  targetCollection?: string;
  /** Field of the target table for the start, if the source names the column differently — otherwise `dateColumn`. */
  startField?: string;
  /** Field of the target table for the end — otherwise `endColumn`. */
  endField?: string;
  /** Field of the target table for the resource — otherwise `resourceColumn`. */
  resourceField?: string;
  /**
   * For tablet (ADR 0410, physio demo PH9): Back, Next, Today and the choice of view as
   * buttons of at least 44 px — otherwise 24–32 px, too small for a finger in the treatment room.
   * The appointment bars grow to 44 px as well and wrap their title (finding BA12); the weeks then
   * take the height their bars need and the calendar scrolls instead of letting bars overlap.
   */
  touch?: boolean;
}

/** What is being dragged (ADR 0305): the whole appointment or its end. */
interface Zug {
  kind: 'move' | 'end';
  item: CalendarItem;
  /** The day of the appointment under the pointer when grabbing — the move counts from there. */
  grabDay: string;
  /** Width of the grabbed bar piece — the copy at the pointer is as wide as the original. */
  width: number;
}

/** Target of a cell: day, grid row and, in the resource view, its resource. */
interface Ziel {
  day: string;
  zeile: string;
  resource?: string;
}

/** Was eine gezogene Zelle mitbringt. */
interface ZugDaten {
  kind: 'move' | 'end';
  item: CalendarItem;
  col: number;
  span: number;
  tage: string[];
}

/** A moved appointment, until the source delivers it with the new state. */
interface Verschiebung extends PlannedRange {
  resource?: string;
  /** Saved — on the next reload of the source the overlay is dropped. */
  done: boolean;
}

/** Visible lanes — three per week in the month, more room in the week, four per resource. */
const LANES: Record<CalendarView, number> = { month: 3, week: 8, resources: 4 };

/** Paging must rest this long before the calendar reloads (ADR 0307). */
const NACHLADEN_NACH_MS = 250;

const knopfCls =
  'px-2 py-1 text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-100 rounded hover:bg-gray-100 dark:hover:bg-gray-700';
/** The same buttons in finger size (`touch`, ADR 0410). */
const knopfFingerCls =
  'min-h-11 min-w-11 px-3 text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-100 rounded hover:bg-gray-100 dark:hover:bg-gray-700';

/** Size and text of an appointment bar — 13 px with one cut-off line, or finger-sized (`touch`, BA12). */
const balkenCls = 'text-[10px] leading-tight px-1 truncate';
const balkenFingerCls =
  'flex min-h-11 min-w-0 items-center px-1.5 py-1 text-xs font-medium leading-snug break-words';

/**
 * Calendar with three views (ADR 0301/0303): month, week and resources — crews, employees
 * or devices as rows, the days of the week as columns. Appointments appear as bars from start
 * to end; assignment, pieces, lanes and resource rows are computed by the pure, tested
 * `calendar-grid.ts`, this component only draws.
 */
export default function CalendarElement({ element, initialData, appId }: ElementProps) {
  // The own card — from look generation 2 from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const ctx = usePageContext();
  const navigate = useNavigate();
  const { triggerReload, triggerReloadMany } = useReloadContext();
  const config = element.config as unknown as CalendarConfig;
  const rows = initialData as Record<string, unknown>[];
  const titleColumn = config.titleColumn ?? 'title';
  const dateColumn = config.dateColumn ?? 'date';
  const endColumn = config.endColumn || undefined;
  const resourceColumn = config.resourceColumn || undefined;
  const workdays = useMemo(() => normalizeWorkdays(config.workdays), [config.workdays]);
  const finger = config.touch === true;
  const leisteCls = finger ? knopfFingerCls : knopfCls;
  // The active view in the app's accent from look generation 2 on (BA12), before that dark gray.
  const akzentStelle = useAkzentStelle();

  // Today in local time — in UTC, between 0 and 2 o'clock yesterday would still be marked.
  const today = localDayKey(new Date())!;
  const startView: CalendarView =
    config.view === 'week' || (config.view === 'resources' && resourceColumn)
      ? config.view
      : 'month';
  const [view, setView] = useState<CalendarView>(startView);
  const [anchor, setAnchor] = useState(today);

  // The data model knows the resources (selection values): for a
  // `record` source its table, otherwise the named one. Without an answer the occurring values remain.
  const ds = element.data_source as { type?: string; collection?: string } | null;
  const schemaCollection =
    (ds?.type === 'record' ? ds.collection : undefined) ?? config.resourceCollection;
  const { data: declared } = useQuery({
    queryKey: ['calendar-resources', appId, schemaCollection, resourceColumn],
    enabled: Boolean(resourceColumn && schemaCollection),
    queryFn: async () => {
      const r = await api.get<{ data: { fields: Array<{ name: string; options?: string[] }> } }>(
        `/api/apps/${appId}/records/${encodeURIComponent(schemaCollection!)}/schema`
      );
      const feld = r.data.fields.find((f) => f.name === resourceColumn);
      return feld?.options && feld.options.length > 0 ? feld.options : null;
    },
    staleTime: 60_000,
  });

  // Dragging (ADR 0305): the target is the table of the `record` source, otherwise the chosen target table —
  // the same rule as for the table (ADR 0228); writing happens only with `record_key`.
  const writeCollection =
    ds?.type === 'record' ? (ds.collection ?? '').trim() : (config.targetCollection ?? '').trim();
  const ziehbar = Boolean(config.editable && writeCollection);
  const [verschoben, setVerschoben] = useState<Map<string, Verschiebung>>(() => new Map());
  const [fehler, setFehler] = useState<string | null>(null);
  // The new position applies immediately; the overlay is dropped as soon as the source is back after
  // saving — otherwise the bar would jump back to its old place until reload.
  useEffect(() => {
    setVerschoben((alt) => {
      if (alt.size === 0) return alt;
      const offen = new Map([...alt].filter(([, v]) => !v.done));
      return offen.size === alt.size ? alt : offen;
    });
  }, [rows]);
  const shownRows = useMemo(() => {
    if (verschoben.size === 0) return rows;
    return rows.map((r) => {
      const v = verschoben.get(String(r['record_key'] ?? ''));
      if (!v) return r;
      return {
        ...r,
        [dateColumn]: v.start,
        ...(endColumn ? { [endColumn]: v.end } : {}),
        ...(resourceColumn && v.resource !== undefined ? { [resourceColumn]: v.resource } : {}),
      };
    });
  }, [rows, verschoben, dateColumn, endColumn, resourceColumn]);

  const items = useMemo(
    () => calendarItems(shownRows, dateColumn, endColumn),
    [shownRows, dateColumn, endColumn]
  );
  const ressourcen = useMemo(
    () => (resourceColumn ? resourceRows(items, resourceColumn, declared ?? null) : []),
    [items, resourceColumn, declared]
  );
  const farben = useMemo(() => {
    const explicit: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(config.resourceColors ?? {})) {
      explicit[k] = safeCssColor(v);
    }
    return new Map(ressourcen.map((r, i) => [r.key, resourceColor(r.key, i, explicit)]));
  }, [ressourcen, config.resourceColors]);

  // The visible period (ADR 0307) — reported as the element's value (`from`/`to`), so that other
  // sources can name it, and with `loadVisibleRange` the filter of the own source.
  const sicht = calendarVisibleRange(view, anchor);
  const [sichtVon, sichtBis] = [sicht.from, sicht.to];
  const [ay, am] = [Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)) - 1];
  const monthGrid = useMemo(() => buildMonthGrid(ay, am), [ay, am]);
  const weekGrid = useMemo(() => buildWeekGrid(anchor), [anchor]);
  const lanes = LANES[view];
  // Holidays of the displayed year and of the neighboring years — a move across the turn of the year and the
  // weeks at the edge of the month grid need them too.
  const region = normalizeHolidayRegion(config.holidayRegion);
  const feiertage = useMemo(
    () =>
      region
        ? holidaysBetween(`${ay - 1}-01-01`, `${ay + 1}-12-31`, region)
        : new Map<string, HolidayKey>(),
    [region, ay]
  );
  const monthLayout = useMemo(
    () => layoutWeeks(monthGrid, items, { workdays, holidays: feiertage, maxLanes: lanes }),
    [monthGrid, items, workdays, feiertage, lanes]
  );
  const weekLayout = useMemo(
    () => layoutWeeks(weekGrid, items, { workdays, holidays: feiertage, maxLanes: lanes }),
    [weekGrid, items, workdays, feiertage, lanes]
  );
  const resourceLayouts = useMemo(
    () =>
      resourceColumn
        ? layoutResources(weekGrid, items, resourceColumn, ressourcen, {
            workdays,
            holidays: feiertage,
            maxLanes: lanes,
          })
        : new Map<string, WeekLayout>(),
    [weekGrid, items, resourceColumn, ressourcen, workdays, feiertage, lanes]
  );

  // Selection as the element's value (ADR 0304) — like the table (ADR 0261): A form loads the
  // appointment via `${page.elements.<ref>.value.record_key}` and creates if it carries none. First
  // report and reload dependents, then trigger: The dialog opens with the new value.
  // Register itself as soon as rows are there — otherwise the element frame would set the **first** row as
  // value (ADR 0117), and a form would hang on an arbitrary appointment. After reloading the
  // selection stays: the same row via its `record_key`, a new appointment (day click) unchanged.
  const [gewaehlt, setGewaehlt] = useState<Record<string, unknown> | null>(null);
  const auswahl = useRef<Record<string, unknown> | null>(null);
  const refName = element.ref_name;
  useEffect(() => {
    if (!refName) return;
    const v = auswahl.current;
    const frisch = v ? (rows.find((r) => gleicheZeile(v, r)) ?? v) : null;
    auswahl.current = frisch;
    ctx.register(refName, {
      value: frisch,
      _type: 'calendar',
      rows,
      from: sichtVon,
      to: sichtBis,
    });
  }, [refName, rows, ctx, sichtVon, sichtBis]);
  const melden = useCallback(
    (row: Record<string, unknown>) => {
      auswahl.current = row;
      if (!refName) return;
      ctx.register(refName, { value: row, _type: 'calendar', rows, from: sichtVon, to: sichtBis });
      triggerReload(refName, ctx.getTree().page.elements);
    },
    [ctx, refName, rows, triggerReload, sichtVon, sichtBis]
  );

  // ── Loading by period (ADR 0307) ──
  // What is loaded, the calendar knows from the same calculation as the server: the first time the
  // period with which it opens, on the instance's day, with the buffer. If the view leaves this
  // range, it reloads itself and its dependents; within it only the dependents that
  // might read `from`/`to`. The effect sits behind the registering: The new period is then
  // already in the context when the request takes it along.
  const laedtZeitraum = config.loadVisibleRange === true;
  const geladen = useRef<DayRange | null>(null);
  useEffect(() => {
    if (!laedtZeitraum || !refName) return;
    const jetzt = { from: sichtVon, to: sichtBis };
    if (geladen.current === null) {
      geladen.current = calendarLoadRange(calendarVisibleRange(startView, instanceDayKey()));
      if (rangeCovers(geladen.current, jetzt)) return;
    }
    // Load only once paging has rested for a quarter second: Whoever clicks ten times wants to see the tenth
    // week, not send ten requests — in the trial fast paging otherwise ran into the
    // server's rate limiter (429), and the calendar showed the error instead of the appointments.
    const zeitgeber = window.setTimeout(() => {
      const grund = { kind: 'value' as const, detail: `${refName}: ${sichtVon} – ${sichtBis}` };
      const werte = ctx.getTree().page.elements;
      if (geladen.current && rangeCovers(geladen.current, jetzt)) {
        triggerReload(refName, werte, grund);
        return;
      }
      geladen.current = calendarLoadRange(jetzt);
      triggerReloadMany([refName], werte, grund);
    }, NACHLADEN_NACH_MS);
    return () => window.clearTimeout(zeitgeber);
    // `startView` applies only to the first run; `ctx` and the triggers are stable enough, the
    // effect should depend on the period alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laedtZeitraum, refName, sichtVon, sichtBis]);

  // ── Dragging (ADR 0305) ──
  // Mouse from 5 px of travel (a click stays a click), finger only after a short hold — otherwise the
  // calendar would hijack every swipe and the page could no longer be scrolled on the tablet (spike V1).
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } })
  );
  const [zug, setZug] = useState<Zug | null>(null);
  const [ziel, setZiel] = useState<Ziel | null>(null);
  // After release the browser often still fires a click on the bar — it must not open a
  // dialog.
  const zuletztGezogen = useRef(0);
  const startField = config.startField || dateColumn;
  const endField = config.endField || endColumn;
  const resourceField = config.resourceField || resourceColumn;

  const speichern = useCallback(
    async (row: Record<string, unknown>, range: PlannedRange, resource: string | undefined) => {
      const key = String(row['record_key'] ?? '');
      if (!key) return;
      const data: Record<string, unknown> = {
        [startField]: shiftDateValue(row[dateColumn], range.start),
      };
      if (endColumn && endField) {
        data[endField] = shiftDateValue(row[endColumn] ?? row[dateColumn], range.end);
      }
      if (resource !== undefined && resourceField) data[resourceField] = resource || null;
      setFehler(null);
      setVerschoben((alt) =>
        new Map(alt).set(key, {
          ...range,
          ...(resource !== undefined ? { resource } : {}),
          done: false,
        })
      );
      try {
        // The same action-less path as form and table: partial update, checked against the data model,
        // `editor`-gated, logged (ADR 0030/0070).
        await api.post(`/api/apps/${appId}/records/${encodeURIComponent(writeCollection)}`, {
          recordKey: key,
          data,
        });
        setVerschoben((alt) => {
          const neu = new Map(alt);
          const v = neu.get(key);
          if (v) neu.set(key, { ...v, done: true });
          return neu;
        });
        ctx.bus.emit('custom', { name: 'reload' });
      } catch (err) {
        setVerschoben((alt) => {
          const neu = new Map(alt);
          neu.delete(key);
          return neu;
        });
        setFehler(apiErrorLine(err, t));
      }
    },
    [appId, ctx, dateColumn, endColumn, endField, resourceField, startField, t, writeCollection]
  );

  const zugBeginn = useCallback((e: DragStartEvent) => {
    const d = e.active.data.current as ZugDaten | undefined;
    if (!d) return;
    // Which day of the bar was grabbed is told by the pointer position in the bar — the appointment moves
    // by the distance from there to the target day, not from its start.
    let versatz = 0;
    const rect = e.active.rect.current.initial;
    const x = zeigerX(e.activatorEvent);
    if (d.kind === 'move' && rect && rect.width > 0 && x !== null) {
      versatz = Math.floor((x - rect.left) / (rect.width / d.span));
      versatz = Math.min(Math.max(versatz, 0), d.span - 1);
    }
    setZug({
      kind: d.kind,
      item: d.item,
      grabDay: d.tage[d.col + versatz] ?? d.item.start,
      width: rect?.width ?? 0,
    });
    setZiel(null);
  }, []);
  const zugUeber = useCallback((e: DragOverEvent) => {
    setZiel((e.over?.data.current as Ziel | undefined) ?? null);
  }, []);
  const zugEnde = useCallback(
    (e: DragEndEvent) => {
      const z = zug;
      const over = (e.over?.data.current as Ziel | undefined) ?? null;
      setZug(null);
      setZiel(null);
      zuletztGezogen.current = Date.now();
      if (!z || !over) return;
      const range =
        z.kind === 'end'
          ? planResize(z.item, over.day)
          : planMove(z.item, z.grabDay, over.day, workdays, feiertage);
      const alt = resourceColumn ? resourceKey(z.item.row, resourceColumn) : undefined;
      const resource =
        z.kind === 'move' && over.resource !== undefined && over.resource !== alt
          ? over.resource
          : undefined;
      if (range.start === z.item.start && range.end === z.item.end && resource === undefined)
        return;
      void speichern(z.item.row, range, resource);
    },
    [zug, workdays, feiertage, resourceColumn, speichern]
  );
  const zugAbbruch = useCallback(() => {
    setZug(null);
    setZiel(null);
  }, []);
  // Preview: where the appointment would fall. In the resource view only in one row — when
  // moving the one under the pointer, when dragging the end its own; in the month across all weeks.
  const vorschau = useMemo<Vorschau | null>(() => {
    if (!zug || !ziel) return null;
    const r =
      zug.kind === 'end'
        ? planResize(zug.item, ziel.day)
        : planMove(zug.item, zug.grabDay, ziel.day, workdays, feiertage);
    const zeile =
      view !== 'resources' || !resourceColumn
        ? null
        : zug.kind === 'end'
          ? `r:${resourceKey(zug.item.row, resourceColumn)}`
          : ziel.zeile;
    return { ...r, zeile };
  }, [zug, ziel, workdays, feiertage, view, resourceColumn]);

  // Rule 17: first all hooks, then guards. Only the build state is intercepted —
  // without a configured data source nothing was ever requested. An empty
  // result set the element continues to show as an empty structure (a calendar without
  // appointments should show its month).
  if (!hasDataSource(element)) {
    return <EmptyState reason="no-source" element={element} />;
  }

  const colorOf = (item: CalendarItem): string =>
    (config.colorColumn ? safeCssColor(item.row[config.colorColumn]) : null) ??
    (resourceColumn ? farben.get(resourceKey(item.row, resourceColumn)) : undefined) ??
    '#3b82f6';

  const ausloesen = (def: CalendarClickDef | undefined, row: Record<string, unknown>) => {
    if (def?.type !== 'navigate' && def?.type !== 'emit_event') return;
    void executeElementAction(
      {
        type: def.type,
        ...(def.url ? { url: resolveRowTemplate(def.url, row) } : {}),
        ...(def.eventName ? { eventName: def.eventName } : {}),
      },
      {
        ctx,
        navigate: (o) => navigate(o as never),
        ...(element.ref_name ? { source: element.ref_name } : {}),
        payload: row,
      }
    );
  };

  const shift = (delta: number) => {
    if (view === 'month') {
      const m = am + delta;
      const jahr = ay + Math.floor(m / 12);
      const monat = ((m % 12) + 12) % 12;
      setAnchor(`${jahr}-${String(monat + 1).padStart(2, '0')}-01`);
    } else {
      setAnchor(addDays(anchor, 7 * delta));
    }
  };

  const terminKlick = (row: Record<string, unknown>) => {
    if (Date.now() - zuletztGezogen.current < 400) return;
    setGewaehlt(row);
    melden(row);
    ausloesen(config.onItemClick, row);
  };
  const tagKlick = config.onDayClick
    ? (day: string, resource?: string) => {
        const row: Record<string, unknown> = { [dateColumn]: day };
        if (endColumn) row[endColumn] = day;
        if (resourceColumn && resource) row[resourceColumn] = resource;
        setGewaehlt(null);
        melden(row);
        ausloesen(config.onDayClick, row);
      }
    : undefined;
  const klick: WeekKlick = {
    onItem: terminKlick,
    onDay: tagKlick,
    selected: gewaehlt,
    ziehen: ziehbar ? { zug, vorschau, ende: Boolean(endColumn) } : null,
  };

  const montag = weekGrid[0]!.date;
  const sonntag = weekGrid[6]!.date;
  const titel =
    view === 'month'
      ? monthTitle(anchor, locale)
      : t('calendar.weekLabel', {
          week: isoWeekNumber(montag),
          from: shortDay(montag, locale),
          to: shortDay(sonntag, locale),
        });

  const ansichten: CalendarView[] = resourceColumn
    ? ['month', 'week', 'resources']
    : ['month', 'week'];

  return (
    // `@container`: name column and day headers follow the width of the calendar, not
    // of the screen — it also stands half-width next to other things (ADR 0303, addendum).
    <DndContext
      sensors={sensors}
      // The target is the day under the pointer. The default (`rectIntersection`) would take the cell that
      // the dragged bar covers most — with a three-day bar one day off.
      collisionDetection={pointerWithin}
      onDragStart={zugBeginn}
      onDragOver={zugUeber}
      onDragEnd={zugEnde}
      onDragCancel={zugAbbruch}
      accessibility={{
        screenReaderInstructions: { draggable: t('calendar.dragHint') },
        announcements: {
          onDragStart: () => t('calendar.dragStarted'),
          onDragOver: ({ over }) =>
            over
              ? t('calendar.dragOver', {
                  date: shortDay(String(over.data.current?.day ?? ''), locale),
                })
              : undefined,
          onDragEnd: ({ over }) =>
            over
              ? t('calendar.dragDropped', {
                  date: shortDay(String(over.data.current?.day ?? ''), locale),
                })
              : t('calendar.dragCancelled'),
          onDragCancel: () => t('calendar.dragCancelled'),
        },
      }}
    >
      <div className={`@container h-full flex flex-col ${karte.flaeche} p-3`} {...karte.attribut}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t('calendar.previous')}
              onClick={() => shift(-1)}
              className={leisteCls}
            >
              ‹
            </button>
            <button
              type="button"
              aria-label={t('calendar.next')}
              onClick={() => shift(1)}
              className={leisteCls}
            >
              ›
            </button>
            <button
              type="button"
              data-testid="calendar-today"
              onClick={() => setAnchor(today)}
              className={`${leisteCls} ${config.touch === true ? 'text-sm' : 'text-xs'}`}
            >
              {t('calendar.today')}
            </button>
          </div>
          <span
            data-testid="calendar-title"
            className="text-sm font-semibold text-gray-700 dark:text-gray-200"
          >
            {titel}
          </span>
          <div
            role="group"
            className="flex rounded border border-gray-200 dark:border-gray-700 overflow-hidden"
          >
            {ansichten.map((v) => (
              <button
                key={v}
                type="button"
                data-testid={`calendar-view-${v}`}
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`${config.touch === true ? 'min-h-11 px-3 text-sm' : 'px-2 py-0.5 text-xs'} ${
                  view === v
                    ? akzentStelle('ansichtAktiv')
                    : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'
                }`}
              >
                {t(`calendar.view_${v}`)}
              </button>
            ))}
          </div>
        </div>

        {fehler && (
          <div
            role="alert"
            data-testid="calendar-move-error"
            className="mb-2 flex items-start gap-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
          >
            <span className="flex-1">{t('calendar.moveFailed', { reason: fehler })}</span>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => setFehler(null)}
              className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-200"
            >
              ×
            </button>
          </div>
        )}

        {view === 'month' && (
          <>
            <WeekdayHeader workdays={workdays} feiertage={feiertage} />
            {/* Finger-sized bars do not fit into a sixth of the height: each week takes at least what its
              bars need and the month scrolls — shrinking the lanes would stack the bars on each other. */}
            <div
              data-testid="calendar-month"
              className={`grid gap-px flex-1 min-h-0 ${
                finger
                  ? 'grid-rows-[repeat(6,minmax(min-content,1fr))] overflow-y-auto'
                  : 'grid-rows-6'
              }`}
            >
              {Array.from({ length: monthGrid.length / 7 }, (_, week) => (
                <WeekRow
                  key={week}
                  tage={monthGrid.slice(week * 7, week * 7 + 7)}
                  layout={monthLayout}
                  week={week}
                  zeile={`w${week}`}
                  lanes={lanes}
                  workdays={workdays}
                  feiertage={feiertage}
                  today={today}
                  titleColumn={titleColumn}
                  colorOf={colorOf}
                  klick={klick}
                  finger={finger}
                  showDayNumbers
                />
              ))}
            </div>
          </>
        )}

        {view === 'week' && (
          <>
            <WeekdayHeader
              workdays={workdays}
              feiertage={feiertage}
              tage={weekGrid}
              today={today}
            />
            <div
              data-testid="calendar-week-view"
              className={`grid flex-1 min-h-0 ${
                finger ? 'grid-rows-[minmax(min-content,1fr)] overflow-y-auto' : ''
              }`}
            >
              <WeekRow
                tage={weekGrid}
                layout={weekLayout}
                week={0}
                zeile="w0"
                lanes={lanes}
                workdays={workdays}
                feiertage={feiertage}
                today={today}
                titleColumn={titleColumn}
                colorOf={colorOf}
                klick={klick}
                finger={finger}
              />
            </div>
          </>
        )}

        {view === 'resources' && resourceColumn && (
          <div
            data-testid="calendar-resources"
            className="grid flex-1 min-h-0 overflow-auto gap-px content-start grid-cols-[minmax(3.5rem,5.5rem)_1fr] @xl:grid-cols-[minmax(6rem,10rem)_1fr]"
          >
            <span />
            <WeekdayHeader
              workdays={workdays}
              feiertage={feiertage}
              tage={weekGrid}
              today={today}
            />
            {ressourcen.length === 0 && (
              <p className="col-span-2 py-4 text-center text-xs text-gray-400 dark:text-gray-500">
                {t('calendar.noResources')}
              </p>
            )}
            {ressourcen.map((r) => (
              <ResourceRowView
                key={r.key || '∅'}
                label={r.key || t('calendar.noResource')}
                color={farben.get(r.key) ?? '#64748b'}
                tage={weekGrid}
                layout={resourceLayouts.get(r.key)!}
                lanes={lanes}
                workdays={workdays}
                feiertage={feiertage}
                today={today}
                titleColumn={titleColumn}
                colorOf={colorOf}
                klick={klick}
                finger={finger}
                resource={r.key}
                zeile={`r:${r.key}`}
              />
            ))}
          </div>
        )}
      </div>
      {/* The copy at the pointer hangs on the `body`: The week rows clip (`overflow-hidden`), and
        a bar that leaves its row would otherwise vanish — when changing the resource exactly when
        you want to see it. */}
      {typeof document !== 'undefined' &&
        createPortal(
          <DragOverlay dropAnimation={null}>
            {zug?.kind === 'move' ? (
              <div
                className={`${finger ? balkenFingerCls : balkenCls} rounded text-white shadow-lg cursor-grabbing`}
                style={{
                  width: zug.width || undefined,
                  background: colorOf(zug.item),
                }}
              >
                {String(zug.item.row[titleColumn] ?? '')}
              </div>
            ) : null}
          </DragOverlay>,
          document.body
        )}
    </DndContext>
  );
}

/** The x coordinate of the pointer when grabbing — mouse or finger. */
function zeigerX(e: Event | null): number | null {
  if (!e) return null;
  if ('touches' in e) {
    const t = (e as TouchEvent).touches[0] ?? (e as TouchEvent).changedTouches[0];
    return t ? t.clientX : null;
  }
  return 'clientX' in e ? (e as MouseEvent).clientX : null;
}

function WeekdayHeader({
  workdays,
  feiertage,
  tage,
  today,
}: {
  workdays: number[] | null;
  feiertage: ReadonlyMap<string, HolidayKey>;
  tage?: CalendarDay[];
  today?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  return (
    <div className="grid grid-cols-7 gap-px text-center text-xs font-medium mb-1">
      {weekdayNames(locale).map((w, col) => {
        const tag = tage?.[col];
        const feiertag = tag ? feiertage.get(tag.date) : undefined;
        const name = feiertag ? t(`calendar.holiday.${feiertag}`) : undefined;
        return (
          // Weekday and date wrap separately: If the column does not suffice for “Mo 19.10.”,
          // the date stands below instead of above the neighboring day; in the narrow calendar (under 28rem,
          // phone) only the day — month and year are named by the title.
          <div
            key={col}
            title={name}
            className={`flex min-w-0 flex-wrap justify-center gap-x-1 overflow-hidden ${
              tag && tag.date === today
                ? 'font-bold text-blue-600 dark:text-blue-400'
                : isFreeColumn(col, workdays) || feiertag
                  ? 'text-gray-300 dark:text-gray-600'
                  : 'text-gray-400 dark:text-gray-500'
            }`}
          >
            <span className="whitespace-nowrap">{w}</span>
            {tag && (
              <span className="whitespace-nowrap">
                <span className="@md:hidden">{dayOfMonth(tag.date, locale)}</span>
                <span className="hidden @md:inline">{shortDay(tag.date, locale)}</span>
              </span>
            )}
            {name && (
              // The name in a row of its own, shortened — in full it stands in the tooltip.
              <span
                data-testid="calendar-holiday"
                className="w-full truncate text-[10px] font-normal text-rose-500 dark:text-rose-400"
              >
                {name}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ResourceRowView({
  label,
  color,
  ...rest
}: { label: string; color: string } & Omit<WeekRowProps, 'week'>) {
  return (
    <>
      <div
        data-testid="calendar-resource"
        className="flex items-start gap-1.5 px-1 pt-1 text-xs text-gray-700 dark:text-gray-200 border-t border-gray-100 dark:border-gray-700"
      >
        <span
          aria-hidden="true"
          className="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ background: color }}
        />
        <span className="truncate">{label}</span>
      </div>
      <WeekRow {...rest} week={0} minHeight />
    </>
  );
}

/** The same row — after reloading they are new objects, the `record_key` remains. */
function gleicheZeile(a: Record<string, unknown> | null, b: Record<string, unknown>): boolean {
  if (!a) return false;
  if (a === b) return true;
  const k = a['record_key'];
  return k !== undefined && k !== null && k !== '' && k === b['record_key'];
}

/** Where a dragged appointment would fall; `zeile` only in the resource view, otherwise every week. */
interface Vorschau extends PlannedRange {
  zeile: string | null;
}

/** Click wiring per week (ADR 0304): choose appointment, click day, chosen appointment. */
interface WeekKlick {
  onItem: (row: Record<string, unknown>) => void;
  onDay: ((day: string, resource?: string) => void) | undefined;
  selected: Record<string, unknown> | null;
  /** Dragging (ADR 0305) — `null` if the calendar may not or cannot write. */
  ziehen: { zug: Zug | null; vorschau: Vorschau | null; ende: boolean } | null;
}

interface WeekRowProps {
  tage: CalendarDay[];
  layout: WeekLayout;
  week: number;
  /** ID of the row in the grid (`w0` … or `r:<resource>`) — target when dragging. */
  zeile: string;
  lanes: number;
  workdays: number[] | null;
  /** Holidays (ADR 0306) — calendar day → key of the name. */
  feiertage: ReadonlyMap<string, HolidayKey>;
  today: string;
  titleColumn: string;
  colorOf: (item: CalendarItem) => string;
  klick: WeekKlick;
  /** Finger-sized bars (`touch`, BA12): the lanes take their content instead of shrinking. */
  finger?: boolean;
  /** Resource of the row — a day click creates with it prefilled. */
  resource?: string;
  showDayNumbers?: boolean;
  minHeight?: boolean;
}

/** A week as a grid: day cells, above them the bars in lanes, last “+N”. */
function WeekRow({
  tage,
  layout,
  week,
  zeile,
  lanes,
  workdays,
  feiertage,
  today,
  titleColumn,
  colorOf,
  klick,
  finger,
  resource,
  showDayNumbers,
  minHeight,
}: WeekRowProps) {
  const { t } = useTranslation();
  const stuecke = layout.segments.filter((s) => s.week === week);
  const tagListe = tage.map((c) => c.date);
  const v = klick.ziehen?.vorschau ?? null;
  return (
    <div
      data-testid="calendar-week"
      className={`grid grid-cols-7 gap-px min-h-0 overflow-hidden ${minHeight ? 'min-h-[3.5rem]' : ''}`}
      // Row 1 = day number, then one row per lane, last “+N”. Finger-sized lanes never shrink below
      // their bars (`auto`) — with `minmax(0, auto)` a short week would let a 44 px bar overlap the next lane.
      style={{
        gridTemplateRows: `auto repeat(${lanes}, ${finger ? 'auto' : 'minmax(0, auto)'}) 1fr`,
      }}
    >
      {tage.map((cell, col) => (
        <DayCell
          key={cell.date}
          cell={cell}
          col={col}
          zeile={zeile}
          frei={isFreeColumn(col, workdays) || feiertage.has(cell.date)}
          {...(feiertage.has(cell.date)
            ? { feiertag: t(`calendar.holiday.${feiertage.get(cell.date)!}`) }
            : {})}
          klick={klick}
          {...(resource !== undefined ? { resource } : {})}
          vorschau={
            v !== null &&
            (v.zeile === null || v.zeile === zeile) &&
            cell.date >= v.start &&
            cell.date <= v.end
          }
        />
      ))}
      {tage.map((cell, col) => (
        <span
          key={`n-${cell.date}`}
          className={`pointer-events-none flex min-w-0 overflow-hidden whitespace-nowrap text-xs px-1 pt-0.5 ${
            cell.date === today
              ? 'font-bold text-blue-600 dark:text-blue-400'
              : cell.inMonth
                ? 'text-gray-600 dark:text-gray-300'
                : 'text-gray-300 dark:text-gray-600'
          }`}
          style={{ gridColumn: col + 1, gridRow: 1 }}
        >
          {showDayNumbers ? cell.day : ''}
          {showDayNumbers && feiertage.has(cell.date) && (
            // In the month the name stands behind the day number, shortened; week and resources name
            // it in the header.
            <span
              data-testid="calendar-holiday"
              className="ml-1 hidden min-w-0 truncate text-[10px] font-normal text-rose-500 dark:text-rose-400 @md:block"
            >
              {t(`calendar.holiday.${feiertage.get(cell.date)!}`)}
            </span>
          )}
        </span>
      ))}
      {stuecke.map((s) => {
        const titel = String(s.item.row[titleColumn] ?? '');
        const key = `${s.item.start}-${s.col}-${s.lane}-${titel}`;
        const schluessel = String(s.item.row['record_key'] ?? '');
        const ziehbar = klick.ziehen !== null && schluessel !== '';
        const daten: ZugDaten = {
          kind: 'move',
          item: s.item,
          col: s.col,
          span: s.span,
          tage: tagListe,
        };
        return (
          <Bar
            key={key}
            id={`m|${zeile}|${schluessel}|${s.col}`}
            daten={daten}
            ziehbar={ziehbar}
            gezogen={klick.ziehen?.zug?.item.row === s.item.row}
            titel={titel}
            farbe={colorOf(s.item)}
            gewaehlt={gleicheZeile(klick.selected, s.item.row)}
            finger={finger === true}
            lane={s.lane}
            continuesBefore={s.continuesBefore}
            continuesAfter={s.continuesAfter}
            onClick={() => klick.onItem(s.item.row)}
          />
        );
      })}
      {klick.ziehen?.ende &&
        stuecke
          .filter(
            (s) =>
              !s.continuesAfter &&
              String(s.item.row['record_key'] ?? '') !== '' &&
              klick.ziehen?.zug?.item.row !== s.item.row
          )
          .map((s) => (
            <EndHandle
              key={`e-${s.item.start}-${s.col}-${s.lane}`}
              id={`e|${zeile}|${String(s.item.row['record_key'])}|${s.col}`}
              daten={{ kind: 'end', item: s.item, col: s.col, span: s.span, tage: tagListe }}
              titel={String(s.item.row[titleColumn] ?? '')}
              col={s.col + s.span}
              lane={s.lane}
            />
          ))}
      {tage.map((cell, col) => {
        const mehr = layout.hidden.get(cell.date) ?? 0;
        return mehr > 0 ? (
          <span
            key={`m-${cell.date}`}
            className="pointer-events-none text-[10px] px-1 text-gray-400 dark:text-gray-500"
            style={{ gridColumn: col + 1, gridRow: lanes + 2 }}
          >
            +{mehr}
          </span>
        ) : null;
      })}
    </div>
  );
}

/**
 * A day cell: with `onDayClick` a button (create on this day), when dragging the target — via
 * `data` the calendar learns day, row and resource.
 */
function DayCell({
  cell,
  col,
  zeile,
  frei,
  feiertag,
  klick,
  resource,
  vorschau,
}: {
  cell: CalendarDay;
  col: number;
  zeile: string;
  frei: boolean;
  /** Name of the holiday (translated) — tooltip and read-aloud text. */
  feiertag?: string;
  klick: WeekKlick;
  resource?: string;
  vorschau: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const ziel: Ziel = { day: cell.date, zeile, ...(resource !== undefined ? { resource } : {}) };
  const { setNodeRef } = useDroppable({
    id: `${zeile}|${cell.date}`,
    data: ziel,
    disabled: klick.ziehen === null,
  });
  const zelle = {
    'data-testid': 'calendar-day',
    'data-date': cell.date,
    'data-free': frei ? 'true' : undefined,
    'data-holiday': feiertag,
    title: feiertag,
    'data-preview': vorschau ? 'true' : undefined,
    className: `border rounded ${
      vorschau
        ? 'border-blue-400 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/50'
        : `border-gray-100 dark:border-gray-700 ${
            !cell.inMonth
              ? 'bg-gray-50 dark:bg-gray-900'
              : frei
                ? 'bg-gray-100/70 dark:bg-gray-900/60'
                : 'bg-white dark:bg-gray-800'
          }`
    }`,
    style: { gridColumn: col + 1, gridRow: '1 / -1' },
  };
  // With `onDayClick` the day is a button: create on this day (and for this resource).
  const onDay = klick.onDay;
  return onDay ? (
    <button
      ref={setNodeRef}
      type="button"
      {...zelle}
      className={`${zelle.className} cursor-pointer hover:border-blue-300 dark:hover:border-blue-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500`}
      aria-label={
        (resource
          ? t('calendar.newOnFor', { date: shortDay(cell.date, locale), resource })
          : t('calendar.newOn', { date: shortDay(cell.date, locale) })) +
        (feiertag ? ` – ${feiertag}` : '')
      }
      onClick={() => onDay(cell.date, resource || undefined)}
    />
  ) : (
    <div ref={setNodeRef} {...zelle} />
  );
}

/** A bar piece: clickable (ADR 0304), with a write target also draggable (ADR 0305). */
function Bar({
  id,
  daten,
  ziehbar,
  gezogen,
  titel,
  farbe,
  gewaehlt,
  finger,
  lane,
  continuesBefore,
  continuesAfter,
  onClick,
}: {
  id: string;
  daten: ZugDaten;
  ziehbar: boolean;
  gezogen: boolean;
  titel: string;
  farbe: string;
  gewaehlt: boolean;
  finger: boolean;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  onClick: () => void;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id,
    data: daten,
    disabled: !ziehbar,
  });
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-testid="calendar-bar"
      data-span={daten.span}
      data-draggable={ziehbar ? 'true' : undefined}
      aria-pressed={gewaehlt}
      onClick={onClick}
      {...(ziehbar ? listeners : {})}
      className={`mx-0.5 mb-0.5 ${finger ? balkenFingerCls : balkenCls} text-left text-white hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
        ziehbar ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      } ${isDragging || gezogen ? 'opacity-40' : ''} ${
        gewaehlt
          ? 'ring-2 ring-offset-1 ring-gray-900 dark:ring-white dark:ring-offset-gray-800'
          : ''
      } ${continuesBefore ? 'rounded-l-none -ml-px' : 'rounded-l'} ${
        continuesAfter ? 'rounded-r-none -mr-px' : 'rounded-r'
      }`}
      style={{
        gridColumn: `${daten.col + 1} / span ${daten.span}`,
        gridRow: lane + 2,
        // The color comes from the data row or the resource — only checked into the style
        // (ADR 0094/0173); `background` would otherwise also take `url(…)`.
        background: farbe,
      }}
      title={titel}
    >
      {/* Wrapped, but at most three lines — a long title must not stretch the whole week. */}
      {finger ? <span className="line-clamp-3 min-w-0">{titel}</span> : titel}
    </button>
  );
}

/** Handle at the end of an appointment: dragging extends or shortens it (ADR 0305). */
function EndHandle({
  id,
  daten,
  titel,
  col,
  lane,
}: {
  id: string;
  daten: ZugDaten;
  titel: string;
  col: number;
  lane: number;
}) {
  const { t } = useTranslation();
  const { setNodeRef, listeners } = useDraggable({ id, data: daten });
  // Only for pointers: By keyboard the end is changed in the appointment's form (click/Enter).
  return (
    <span
      ref={setNodeRef}
      {...listeners}
      aria-hidden="true"
      data-testid="calendar-bar-end"
      title={t('calendar.resizeEnd', { title: titel })}
      className="z-10 mb-0.5 mr-0.5 w-2 cursor-ew-resize self-stretch justify-self-end rounded-r bg-black/25 hover:bg-black/40 dark:bg-white/30 dark:hover:bg-white/50"
      style={{ gridColumn: col, gridRow: lane + 2 }}
    />
  );
}
