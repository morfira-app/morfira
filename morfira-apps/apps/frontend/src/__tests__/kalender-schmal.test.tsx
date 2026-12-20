import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0303, addendum — the calendar adapts to its own width: the root is a container, the name
 * column is narrow below `@xl`, the day header consists of separate parts (weekday, date) that
 * wrap instead of running into the neighboring day; below `@md` only the day shows. jsdom does not
 * see the geometry itself — what is here is the structure that carries it.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
// The calendar triggers clicks through the router (ADR 0304) — here without a router.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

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
  vi.setSystemTime(new Date(2026, 9, 20, 12, 0, 0));
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

async function kalender(config: Record<string, unknown>): Promise<HTMLDivElement> {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'b', titleColumn: 't', ...config },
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
            initialData: [{ b: '2026-10-20', t: 'X', k: 'Kolonne 1' }],
            appId: 7,
            pageId: 1,
          } as never
        )
      )
    );
  });
  return container;
}

describe('schmaler Kalender', () => {
  it('die Wurzel ist ein Container, die Namensspalte schmal bis @xl', async () => {
    const div = await kalender({ view: 'resources', resourceColumn: 'k' });
    expect(div.querySelector('.\\@container')).not.toBeNull();
    const raster = div.querySelector('[data-testid="calendar-resources"]')!;
    expect(raster.className).toContain('grid-cols-[minmax(3.5rem,5.5rem)_1fr]');
    expect(raster.className).toContain('@xl:grid-cols-[minmax(6rem,10rem)_1fr]');
    // No fixed column width in the style anymore — it would beat the container classes.
    expect((raster as HTMLElement).style.gridTemplateColumns).toBe('');
  });

  it('Tageskopf: Wochentag und Datum getrennt, im schmalen Kalender nur der Tag', async () => {
    const div = await kalender({ view: 'week' });
    const zellen = [...div.querySelector('.grid.grid-cols-7.mb-1')!.children];
    expect(zellen).toHaveLength(7);
    const di = zellen[1]!;
    expect(di.className).toContain('flex-wrap');
    expect(di.className).toContain('overflow-hidden');
    const [tag, datum] = [...di.querySelectorAll(':scope > span')];
    expect(tag!.textContent).toBe('Di');
    expect(datum!.querySelector('.\\@md\\:hidden')?.textContent).toBe('20.');
    expect(datum!.querySelector('.\\@md\\:inline')?.textContent).toBe('20.10.');
  });
});
