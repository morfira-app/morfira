import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * ADR 0301 — rendered: an appointment Monday to Wednesday is **one** bar across three columns, not
 * three chips; Saturday and Sunday are marked, with `workdays` the chosen days off. And the
 * new multi-select in the properties panel writes a list, even the empty one.
 */

vi.mock('react-i18next', async (orig) => ({
  // The original stays for `lib/i18n` (loaded via the panel), nothing is translated.
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

// The calendar triggers clicks via the router (ADR 0304) — here without a router.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));

const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { mitNachladen } = await import('./kalender-umgebung.js');
const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');
const { DynamicField } = await import('../features/page-editor/config-field-render.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  // The calendar opens the current month — pinned to October 2026.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0));
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

function mount(tree: ReactElement): HTMLDivElement {
  const div = document.createElement('div');
  document.body.appendChild(div);
  container = div;
  const r = createRoot(div);
  root = r;
  // In the product every element sits under the app's QueryClient (since ADR 0303 the calendar asks
  // the data model for resources).
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => r.render(createElement(QueryClientProvider, { client }, tree)));
  return div;
}

function kalender(config: Record<string, unknown>, rows: unknown[]): HTMLDivElement {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config,
    data_source: { type: 'record' } as never,
  };
  return mount(
    createElement(PageContextProvider, {
      initialContext: {
        params: {},
        page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
        user: {},
        app: { APP_ID: 1 },
        sys: {},
        flow: {},
      } as unknown as ContextTree,
      children: mitNachladen(
        createElement(
          CalendarElement as ComponentType<never>,
          {
            element,
            initialData: rows,
            appId: 1,
            pageId: 1,
          } as never
        )
      ),
    })
  );
}

const balken = (div: HTMLElement) => [...div.querySelectorAll('[data-testid="calendar-bar"]')];
const mitText = (div: HTMLElement, text: string) =>
  [...div.querySelectorAll('[data-testid="calendar-bar"]')].filter((s) => s.textContent === text);

describe('Kalender zeichnet Zeiträume als Balken', () => {
  it('Mo–Mi ist ein Balken über drei Spalten, kein dreifacher Eintrag', () => {
    const div = kalender({ dateColumn: 'beginn', endColumn: 'ende', titleColumn: 'titel' }, [
      { beginn: '2026-10-12', ende: '2026-10-14', titel: 'A-2026-007 · Berger' },
    ]);
    const treffer = mitText(div, 'A-2026-007 · Berger');
    expect(treffer).toHaveLength(1);
    expect(treffer[0]!.getAttribute('data-span')).toBe('3');
    expect(treffer[0]!.getAttribute('style') ?? '').toMatch(/grid-column: 1 \/ span 3/);
  });

  it('über das Wochenende: ein Stück bis Sonntag, eines ab Montag', () => {
    const div = kalender({ dateColumn: 'b', endColumn: 'e', titleColumn: 't' }, [
      { b: '2026-10-16', e: '2026-10-20', t: 'Dach' },
    ]);
    expect(balken(div).map((b) => b.getAttribute('data-span'))).toEqual(['3', '2']);
  });

  it('mit Arbeitstagen Mo–Fr läuft der Balken nicht über das Wochenende', () => {
    const div = kalender(
      { dateColumn: 'b', endColumn: 'e', titleColumn: 't', workdays: [1, 2, 3, 4, 5] },
      [{ b: '2026-10-16', e: '2026-10-20', t: 'Dach' }]
    );
    expect(balken(div).map((b) => b.getAttribute('data-span'))).toEqual(['1', '2']);
  });

  it('ohne Endespalte bleibt alles eintägig wie bisher', () => {
    const div = kalender({ dateColumn: 'b', titleColumn: 't' }, [
      { b: '2026-10-12', e: '2026-10-14', t: 'Eintag' },
    ]);
    expect(balken(div).map((b) => b.getAttribute('data-span'))).toEqual(['1']);
  });

  it('Samstag und Sonntag sind als frei markiert, mit workdays die gewählten freien Tage', () => {
    const tage = (div: HTMLElement) => [...div.querySelectorAll('[data-testid="calendar-day"]')];
    const frei = (div: HTMLElement) =>
      tage(div)
        .filter((d) => d.getAttribute('data-free') === 'true')
        .map((d) => d.getAttribute('data-date'));

    const normal = kalender({ dateColumn: 'b' }, []);
    expect(tage(normal)).toHaveLength(42);
    expect(frei(normal)).toHaveLength(12);
    expect(frei(normal)).toContain('2026-10-17');
    expect(frei(normal)).toContain('2026-10-18');
    expect(frei(normal)).not.toContain('2026-10-16');
    act(() => root!.unmount());
    root = undefined;

    const vierTage = kalender({ dateColumn: 'b', workdays: [1, 2, 3, 4] }, []);
    expect(frei(vierTage)).toHaveLength(18);
    expect(frei(vierTage)).toContain('2026-10-16');
  });
});

describe('Mehrfachauswahl im Eigenschaften-Panel', () => {
  const def = {
    type: 'multiselect',
    label: 'Arbeitstage',
    options: [1, 2, 3, 4, 5, 6, 7].map((v) => ({ value: v, label: String(v) })),
  } as never;

  it('schreibt die gewählten Werte in Optionsreihenfolge — auch das Abwählen bis zur leeren Liste', () => {
    const onChange = vi.fn();
    const div = mount(
      createElement(DynamicField, { def, value: [5, 1], onChange, fieldKey: 'workdays' } as never)
    );
    const knoepfe = [...div.querySelectorAll('button')];
    expect(knoepfe.map((k) => k.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'true',
      'false',
      'false',
    ]);
    act(() => knoepfe[2]!.click());
    expect(onChange).toHaveBeenLastCalledWith([1, 3, 5]);
    act(() => knoepfe[0]!.click());
    expect(onChange).toHaveBeenLastCalledWith([5]);
  });

  it('nichts gewählt ergibt [] statt undefined', () => {
    const onChange = vi.fn();
    const div = mount(
      createElement(DynamicField, { def, value: [3], onChange, fieldKey: 'workdays' } as never)
    );
    act(() => [...div.querySelectorAll('button')][2]!.click());
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
