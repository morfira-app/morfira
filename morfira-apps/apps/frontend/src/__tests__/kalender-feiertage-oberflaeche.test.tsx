import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0306 — rendered: with `holidayRegion` public holidays are marked and named (week header,
 * day number in the month, tooltip and screen-reader text of the cell); with workdays they interrupt the
 * bar, and a dragged appointment skips them. Without the setting everything stays as before.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
const { postMock, dnd } = vi.hoisted(() => ({
  postMock: vi.fn(),
  dnd: {
    props: null as null | Record<string, (e: unknown) => void>,
    draggables: new Map<string, { id: string; data: unknown }>(),
  },
}));
vi.mock('../lib/api-client.js', async (orig) => ({
  ...(await orig<typeof import('../lib/api-client.js')>()),
  api: { get: vi.fn(() => Promise.resolve({ data: {} })), post: postMock },
}));
vi.mock('@dnd-kit/core', async (orig) => {
  const echt = await orig<typeof import('@dnd-kit/core')>();
  return {
    ...echt,
    DndContext: (p: Record<string, unknown>) => {
      dnd.props = p as never;
      return createElement(echt.DndContext, p as never);
    },
    useDraggable: (args: { id: string; data: unknown }) => {
      dnd.draggables.set(args.id, args);
      return echt.useDraggable(args as never);
    },
  };
});

const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');
const { kalenderUmgebung } = await import('./kalender-umgebung.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0)); // Tuesday before Christmas, week 52
  postMock.mockReset();
  postMock.mockResolvedValue({ data: {} });
  dnd.props = null;
  dnd.draggables.clear();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

const ZEILEN = [
  { record_key: 'A-1', b: '2026-12-21', e: '2026-12-22', t: 'Dach Berger' },
  { record_key: 'A-2', b: '2026-12-23', e: '2026-12-28', t: 'Sanierung' },
];
const MO_FR = [1, 2, 3, 4, 5];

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
  await act(async () => {
    root!.render(
      kalenderUmgebung(
        createElement(
          CalendarElement as ComponentType<never>,
          { element, initialData: ZEILEN, appId: 7, pageId: 1 } as never
        )
      )
    );
  });
  return container;
}

const zelle = (div: HTMLElement, tag: string) =>
  div.querySelector<HTMLElement>(`[data-testid="calendar-day"][data-date="${tag}"]`)!;
const balken = (div: HTMLElement, text: string) =>
  [...div.querySelectorAll<HTMLElement>('[data-testid="calendar-bar"]')].filter(
    (b) => b.textContent === text
  );

describe('Kalender mit Feiertagen', () => {
  it('Woche: Name im Kopf, Zelle frei mit Tooltip', async () => {
    const div = await kalender({ view: 'week', holidayRegion: 'BY' });
    const namen = [...div.querySelectorAll('[data-testid="calendar-holiday"]')].map(
      (n) => n.textContent
    );
    expect(namen).toEqual(['calendar.holiday.weihnachten1', 'calendar.holiday.weihnachten2']);
    const tag = zelle(div, '2026-12-25');
    expect(tag.dataset['free']).toBe('true');
    expect(tag.getAttribute('title')).toBe('calendar.holiday.weihnachten1');
    expect(zelle(div, '2026-12-24').dataset['holiday']).toBeUndefined();
  });

  it('Monat: Name hinter der Tageszahl', async () => {
    const div = await kalender({ view: 'month', holidayRegion: 'DE' });
    const namen = [...div.querySelectorAll('[data-testid="calendar-holiday"]')].map(
      (n) => n.textContent
    );
    expect(namen).toEqual([
      'calendar.holiday.weihnachten1',
      'calendar.holiday.weihnachten2',
      'calendar.holiday.neujahr', // 1 January is in the December grid
    ]);
  });

  it('ohne Einstellung keine Feiertage', async () => {
    const div = await kalender({ view: 'week' });
    expect(div.querySelectorAll('[data-testid="calendar-holiday"]')).toHaveLength(0);
    expect(zelle(div, '2026-12-25').dataset['free']).toBeUndefined();
  });

  it('mit Arbeitstagen unterbricht der Feiertag den Balken', async () => {
    let div = await kalender({ view: 'week', workdays: MO_FR, holidayRegion: 'DE' });
    expect(balken(div, 'Sanierung').map((b) => b.style.gridColumn)).toEqual(['3 / span 2']);
    act(() => root!.unmount());
    container!.remove();
    div = await kalender({ view: 'week', workdays: MO_FR });
    expect(balken(div, 'Sanierung').map((b) => b.style.gridColumn)).toEqual(['3 / span 3']);
  });

  it('ein gezogener Termin überspringt den Feiertag', async () => {
    await kalender({ view: 'week', workdays: MO_FR, holidayRegion: 'DE', editable: true });
    // Mon–Tue (two workdays) onto Thursday: Thu, then only again Mon 28.12.
    const [, args] = [...dnd.draggables].find(
      ([id]) => id.startsWith('m|') && id.includes('|A-1|')
    )!;
    const active = {
      id: args.id,
      data: { current: args.data },
      rect: { current: { initial: null } },
    };
    const ziel = { day: '2026-12-24', zeile: 'w0' };
    await act(async () => {
      dnd.props!.onDragStart!({ active, activatorEvent: null });
    });
    await act(async () => {
      dnd.props!.onDragOver!({ active, over: { id: 'x', data: { current: ziel } } });
    });
    await act(async () => {
      dnd.props!.onDragEnd!({ active, over: { id: 'x', data: { current: ziel } } });
    });
    expect(postMock).toHaveBeenCalledWith('/api/apps/7/records/auftraege', {
      recordKey: 'A-1',
      data: { b: '2026-12-24', e: '2026-12-28' },
    });
  });
});
