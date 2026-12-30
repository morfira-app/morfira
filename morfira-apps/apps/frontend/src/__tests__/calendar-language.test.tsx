import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';
import {
  dayOfMonth,
  monthTitle,
  shortDay,
  weekdayNames,
} from '../features/elements/calendar/calendar-dates.js';
import { useRegionalStore } from '../lib/format-locale.js';

/**
 * The calendar speaks the interface language (ADR 0590): title, weekdays and dates came from fixed German
 * lists, so an English page showed “Dezember 2026” and “Mo Di Mi”. In German nothing may change.
 */

const language = vi.hoisted(() => ({ current: 'de' }));
vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: language.current },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

const { kalenderUmgebung } = await import('./kalender-umgebung.js');
const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');

describe('how the calendar writes a day', () => {
  it('in German as before: month, weekdays from Monday on, `19.10.` and `19.`', () => {
    const months = Array.from({ length: 12 }, (_, m) =>
      monthTitle(`2026-${String(m + 1).padStart(2, '0')}-01`, 'de-DE')
    );
    expect(months).toEqual([
      'Januar 2026',
      'Februar 2026',
      'März 2026',
      'April 2026',
      'Mai 2026',
      'Juni 2026',
      'Juli 2026',
      'August 2026',
      'September 2026',
      'Oktober 2026',
      'November 2026',
      'Dezember 2026',
    ]);
    expect(weekdayNames('de-DE')).toEqual(['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
    expect([shortDay('2026-10-05', 'de-DE'), dayOfMonth('2026-10-05', 'de-DE')]).toEqual([
      '05.10.',
      '05.',
    ]);
  });

  it('in English with the date order of the region', () => {
    expect(monthTitle('2026-12-31', 'en-DE')).toBe('December 2026');
    expect(weekdayNames('en-DE')).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(shortDay('2026-10-05', 'en-DE')).toBe('05/10');
    expect(shortDay('2026-10-05', 'en-US')).toBe('10/05');
    expect(dayOfMonth('2026-10-05', 'en-DE')).toBe('05');
    expect(dayOfMonth('2026-10-05', 'en-US')).toBe('05');
  });

  it('a drop target without a day does not break the announcement', () => {
    expect(shortDay('', 'de-DE')).toBe('');
  });
});

describe('the calendar on the page', () => {
  let container: HTMLDivElement | undefined;
  let root: Root | undefined;

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  beforeEach(() => {
    useRegionalStore.setState({ region: 'DE' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 20, 12, 0, 0));
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.useRealTimers();
  });

  async function show(lang: string, config: Record<string, unknown>): Promise<HTMLDivElement> {
    language.current = lang;
    const element: Partial<PageElement> = {
      id: 1,
      ref_name: 'plan',
      element_type: 'calendar',
      config: { dateColumn: 'b', titleColumn: 't', onDayClick: { type: 'navigate' }, ...config },
      data_source: { type: 'sql' } as never,
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        kalenderUmgebung(
          createElement(
            CalendarElement as ComponentType<never>,
            {
              element,
              initialData: [{ b: '2026-10-20', t: 'X' }],
              appId: 7,
              pageId: 1,
            } as never
          )
        )
      );
    });
    return container;
  }
  const title = (div: HTMLElement) =>
    div.querySelector('[data-testid="calendar-title"]')?.textContent;
  const header = (div: HTMLElement) =>
    [...div.querySelector('.grid.grid-cols-7.mb-1')!.children].map(
      (c) => c.querySelector('span')?.textContent
    );
  const day = (div: HTMLElement) =>
    div.querySelector('[data-date="2026-10-20"]')?.getAttribute('aria-label');

  it.each([
    ['de', 'Oktober 2026', 'Mo', 'calendar.newOn {"date":"20.10."}'],
    ['en', 'October 2026', 'Mon', 'calendar.newOn {"date":"20/10"}'],
  ])('month view in %s', async (lang, month, monday, label) => {
    const div = await show(lang, { view: 'month' });
    expect(title(div)).toBe(month);
    expect(header(div)[0]).toBe(monday);
    expect(day(div)).toBe(label);
  });

  it.each([
    ['de', '19.10.', '25.10.', '19.'],
    ['en', '19/10', '25/10', '19'],
  ])('week view in %s', async (lang, from, to, narrow) => {
    const div = await show(lang, { view: 'week' });
    expect(title(div)).toBe(`calendar.weekLabel ${JSON.stringify({ week: 43, from, to })}`);
    const monday = div.querySelector('.grid.grid-cols-7.mb-1')!.children[0]!;
    expect(monday.querySelector('.\\@md\\:hidden')?.textContent).toBe(narrow);
    expect(monday.querySelector('.\\@md\\:inline')?.textContent).toBe(from);
  });
});
