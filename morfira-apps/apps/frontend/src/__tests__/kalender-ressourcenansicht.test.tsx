import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0303 — rendered: the resource view shows one row per crew, even one without an assignment
 * (select values from the data model), plus “ohne Zuordnung” (unassigned); an assignment stands only in its row,
 * in the color of its crew. Switching and paging by one week.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
const getMock = vi.fn(() =>
  Promise.resolve({
    data: {
      fields: [
        { name: 'kolonne', type: 'select', options: ['Kolonne 1', 'Kolonne 2', 'Büro'] },
        { name: 'titel', type: 'text' },
      ],
    },
  })
);
// The calendar triggers clicks via the router (ADR 0304) — here without a router.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
vi.mock('../lib/api-client.js', () => ({ api: { get: getMock } }));

const { kalenderUmgebung } = await import('./kalender-umgebung.js');
const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 20, 12, 0, 0)); // Tuesday, week 43
  getMock.mockClear();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

const ZEILEN = [
  { b: '2026-10-19', e: '2026-10-21', t: 'Dach Berger', k: 'Kolonne 2' },
  { b: '2026-10-22', e: '2026-10-22', t: 'Reparatur', k: 'Kolonne 1' },
  { b: '2026-10-23', e: '2026-10-23', t: 'Besichtigung', k: null },
];

async function kalender(config: Record<string, unknown>): Promise<HTMLDivElement> {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'b', endColumn: 'e', titleColumn: 't', ...config },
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
            initialData: ZEILEN,
            appId: 7,
            pageId: 1,
          } as never
        )
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}

const zeilen = (div: HTMLElement) =>
  [...div.querySelectorAll('[data-testid="calendar-resource"]')].map((z) => z.textContent);
const balkenIn = (div: HTMLElement, index: number) => {
  const wochen = div.querySelectorAll(
    '[data-testid="calendar-resources"] [data-testid="calendar-week"]'
  );
  return [...wochen[index]!.querySelectorAll('[data-testid="calendar-bar"]')].map((b) => ({
    text: b.textContent,
    span: b.getAttribute('data-span'),
    farbe: (b as HTMLElement).style.background,
  }));
};
const klick = (el: Element | null) =>
  act(() => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

describe('Ressourcenansicht', () => {
  it('je Kolonne eine Zeile — auch ohne Einsatz —, dazu „ohne Zuordnung"', async () => {
    const div = await kalender({
      view: 'resources',
      resourceColumn: 'k',
      resourceCollection: 'auftraege',
    });
    expect(getMock).toHaveBeenCalledWith('/api/apps/7/records/auftraege/schema');
    // The resource column is called `k` in the source, `kolonne` in the model — then only the
    // occurring values apply (that is how it stands in the help).
    expect(zeilen(div)).toEqual(['Kolonne 1', 'Kolonne 2', 'calendar.noResource']);
  });

  it('mit gleichnamigem Feld: Auswahlwerte in ihrer Reihenfolge, Büro ohne Einsatz steht da', async () => {
    const div = await kalender({
      view: 'resources',
      resourceColumn: 'kolonne',
      resourceCollection: 'auftraege',
    });
    // Rows carry `k`, `kolonne` is looked for — here only which rows appear counts.
    expect(zeilen(div)).toEqual(['Kolonne 1', 'Kolonne 2', 'Büro', 'calendar.noResource']);
  });

  it('ein Einsatz steht nur in seiner Zeile, in der Farbe seiner Kolonne', async () => {
    const div = await kalender({
      view: 'resources',
      resourceColumn: 'k',
      resourceColors: { 'Kolonne 2': '#ea580c' },
    });
    // Without a data model: Kolonne 1, Kolonne 2, ohne Zuordnung.
    expect(balkenIn(div, 0)).toEqual([{ text: 'Reparatur', span: '1', farbe: 'rgb(37, 99, 235)' }]);
    expect(balkenIn(div, 1)).toEqual([
      { text: 'Dach Berger', span: '3', farbe: 'rgb(234, 88, 12)' },
    ]);
    expect(balkenIn(div, 2).map((b) => b.text)).toEqual(['Besichtigung']);
  });

  it('ohne Ressourcenspalte gibt es die Ansicht nicht; Woche und Monat schon', async () => {
    const div = await kalender({});
    expect(div.querySelector('[data-testid="calendar-view-resources"]')).toBeNull();
    klick(div.querySelector('[data-testid="calendar-view-week"]'));
    expect(div.querySelector('[data-testid="calendar-title"]')?.textContent).toContain('"week":43');
    expect(div.querySelectorAll('[data-testid="calendar-bar"]')).toHaveLength(3);
  });

  it('blättern um eine Woche und zurück zu heute', async () => {
    const div = await kalender({ view: 'resources', resourceColumn: 'k' });
    klick(div.querySelector('[aria-label="calendar.next"]'));
    expect(div.querySelector('[data-testid="calendar-title"]')?.textContent).toContain('"week":44');
    expect(div.querySelectorAll('[data-testid="calendar-bar"]')).toHaveLength(0);
    klick(div.querySelector('[data-testid="calendar-today"]'));
    expect(div.querySelector('[data-testid="calendar-title"]')?.textContent).toContain('"week":43');
  });
});
