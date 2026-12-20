import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, ElementValue, PageElement } from '@morfira/types';
import {
  calendarLoadRange,
  calendarVisibleRange,
  instanceDayKey,
  rangeCovers,
} from '@morfira/builder-shared';
import { buildMonthGrid, buildWeekGrid } from '../features/elements/calendar/calendar-grid.js';

/**
 * ADR 0307 — the calendar reports its visible range (`from`/`to`) and reloads with
 * `loadVisibleRange` as soon as it leaves the loaded area. The server computes the first range
 * with the same function; here the point is that it matches the rendered grid.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');
const { kalenderUmgebung, nachladen, SEITE } = await import('./kalender-umgebung.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');

describe('sichtbarer Zeitraum = gezeichnetes Raster', () => {
  it('Monat: 42 Tage ab dem Montag vor dem Ersten, 2020–2031', () => {
    for (let jahr = 2020; jahr <= 2031; jahr++) {
      for (let monat = 0; monat < 12; monat++) {
        const raster = buildMonthGrid(jahr, monat);
        const anker = `${jahr}-${String(monat + 1).padStart(2, '0')}-15`;
        expect(calendarVisibleRange('month', anker)).toEqual({
          from: raster[0]!.date,
          to: raster[41]!.date,
        });
      }
    }
  });

  it('Woche und Ressourcen: Montag bis Sonntag, jeder Tag einer Woche', () => {
    for (const tag of ['2026-10-19', '2026-10-21', '2026-10-25', '2026-12-31', '2027-01-03']) {
      const raster = buildWeekGrid(tag);
      const erwartet = { from: raster[0]!.date, to: raster[6]!.date };
      expect(calendarVisibleRange('week', tag)).toEqual(erwartet);
      expect(calendarVisibleRange('resources', tag)).toEqual(erwartet);
    }
  });

  it('der Puffer deckt eine Woche weiter, nicht zwei', () => {
    const geladen = calendarLoadRange(calendarVisibleRange('week', '2026-10-19'));
    expect(rangeCovers(geladen, calendarVisibleRange('week', '2026-10-26'))).toBe(true);
    expect(rangeCovers(geladen, calendarVisibleRange('week', '2026-11-02'))).toBe(false);
    expect(rangeCovers(geladen, calendarVisibleRange('week', '2026-10-12'))).toBe(true);
  });

  it('der Tag der Instanz ist der deutsche, auch kurz nach Mitternacht', () => {
    expect(instanceDayKey(new Date('2026-10-31T23:30:00Z'))).toBe('2026-11-01');
    expect(instanceDayKey(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
  });
});

// ── In the element ──

let container: HTMLDivElement | undefined;
let root: Root | undefined;
const triggerReload = vi.fn();
const triggerReloadMany = vi.fn();
let werte: () => Record<string, ElementValue> = () => ({});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 21, 12, 0, 0)); // Mittwoch, KW 43
  triggerReload.mockReset();
  triggerReloadMany.mockReset();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

/** Also reads the page's element values — so the test sees what the request would carry along. */
function Spion() {
  const ctx = usePageContext();
  werte = () => ctx.getTree().page.elements;
  return null;
}

async function kalender(config: Record<string, unknown>) {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'b', endColumn: 'e', titleColumn: 't', ...config },
    data_source: { type: 'record', collection: 'auftraege' } as never,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const seite = { ...SEITE, page: { ...SEITE.page, elements: {} } } as ContextTree;
  await act(async () => {
    root!.render(
      kalenderUmgebung(
        createElement('div', null, [
          createElement(Spion, { key: 's' }),
          createElement(
            CalendarElement as ComponentType<never>,
            { key: 'k', element, initialData: [], appId: 7, pageId: 1 } as never
          ),
        ]),
        { reload: nachladen({ triggerReload, triggerReloadMany }), seite }
      )
    );
  });
  return container;
}

/** Reloading waits until paging settles (250 ms) — real time, only `Date` is faked. */
const ruhen = () => act(async () => new Promise((r) => setTimeout(r, 300)));

async function weiter(div: HTMLElement, mal = 1, warten = true) {
  for (let i = 0; i < mal; i++) {
    const knopf = [...div.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'calendar.next'
    )!;
    await act(async () => knopf.click());
    if (warten) await ruhen();
  }
}

describe('Kalender meldet und lädt seinen Zeitraum', () => {
  it('meldet from/to — im Monat das Raster, nach dem Umschalten die Woche', async () => {
    const div = await kalender({});
    expect(werte()['plan']).toMatchObject({ from: '2026-09-28', to: '2026-11-08' });
    const woche = [...div.querySelectorAll('button')].find(
      (b) => b.dataset['testid'] === 'calendar-view-week'
    )!;
    await act(async () => woche.click());
    await ruhen();
    expect(werte()['plan']).toMatchObject({ from: '2026-10-19', to: '2026-10-25' });
    // without loadVisibleRange the calendar loads nothing when paging
    expect(triggerReload).not.toHaveBeenCalled();
    expect(triggerReloadMany).not.toHaveBeenCalled();
  });

  it('öffnet ohne Anfrage — der Server hat den Zeitraum schon geladen', async () => {
    await kalender({ loadVisibleRange: true, view: 'week' });
    expect(triggerReload).not.toHaveBeenCalled();
    expect(triggerReloadMany).not.toHaveBeenCalled();
  });

  it('eine Woche weiter: nur die Abhängigen; zwei Wochen weiter: der Kalender selbst', async () => {
    const div = await kalender({ loadVisibleRange: true, view: 'week' });
    await weiter(div);
    expect(triggerReloadMany).not.toHaveBeenCalled();
    expect(triggerReload).toHaveBeenCalledTimes(1);
    expect(triggerReload.mock.calls[0]![0]).toBe('plan');
    await weiter(div);
    expect(triggerReloadMany).toHaveBeenCalledTimes(1);
    const [refs, elemente] = triggerReloadMany.mock.calls[0]!;
    expect(refs).toEqual(['plan']);
    // The new range has already been reported when the request carries it along.
    expect(elemente['plan']).toMatchObject({ from: '2026-11-02', to: '2026-11-08' });
    // Back into the area just loaded: only the dependents again.
    triggerReloadMany.mockClear();
    const zurueck = [...div.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'calendar.previous'
    )!;
    await act(async () => zurueck.click());
    await ruhen();
    expect(triggerReloadMany).not.toHaveBeenCalled();
  });

  it('Monat: jeder Monatswechsel lädt nach', async () => {
    const div = await kalender({ loadVisibleRange: true });
    await weiter(div);
    expect(triggerReloadMany).toHaveBeenCalledTimes(1);
    expect(triggerReloadMany.mock.calls[0]![1]['plan']).toMatchObject({
      from: '2026-10-26',
      to: '2026-12-06',
    });
  });

  it('schnelles Blättern: eine Anfrage für die Woche, bei der es stehen bleibt', async () => {
    const div = await kalender({ loadVisibleRange: true, view: 'week' });
    await weiter(div, 5, false);
    expect(triggerReloadMany).not.toHaveBeenCalled();
    await ruhen();
    expect(triggerReloadMany).toHaveBeenCalledTimes(1);
    expect(triggerReload).not.toHaveBeenCalled();
    expect(triggerReloadMany.mock.calls[0]![1]['plan']).toMatchObject({
      from: '2026-11-23',
      to: '2026-11-29',
    });
  });

  it('liegt das Heute des Browsers in einem anderen Monat als das der Instanz, lädt er beim Öffnen', async () => {
    const vorher = process.env['TZ'];
    process.env['TZ'] = 'UTC';
    try {
      // 23:30 UTC on 31.10. — already 1 November in Germany
      vi.setSystemTime(new Date('2026-10-31T23:30:00Z'));
      await kalender({ loadVisibleRange: true });
      await ruhen();
      expect(triggerReloadMany).toHaveBeenCalledTimes(1);
      expect(triggerReloadMany.mock.calls[0]![1]['plan']).toMatchObject({ from: '2026-09-28' });
    } finally {
      if (vorher === undefined) delete process.env['TZ'];
      else process.env['TZ'] = vorher;
    }
  });
});
