import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, useEffect, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0304 — rendered, with a real page context: a click on an appointment makes it the value
 * of the calendar (like the table's selection), reloads dependents and triggers `onItemClick`; a
 * click on a day reports a new appointment without a key with day, end and resource. Before
 * the first click nothing is selected — not the first row (ADR 0117).
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateMock }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { kalenderUmgebung, nachladen } = await import('./kalender-umgebung.js');
type Ctx = ReturnType<typeof usePageContext>;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let seite: Ctx | undefined;
let ereignisse: Array<{ name: string; payload?: unknown; source?: string }> = [];
const triggerReload = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 20, 12, 0, 0)); // Tuesday, week 43
  navigateMock.mockClear();
  triggerReload.mockClear();
  ereignisse = [];
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

/** Grabs the page context and listens on the bus — like a dialog with `openEvent`. */
function Sonde(): ReactElement | null {
  const ctx = usePageContext();
  seite = ctx;
  useEffect(() => ctx.bus.on('custom', (e) => void ereignisse.push(e)), [ctx]);
  return null;
}

const ZEILEN = () => [
  {
    record_key: 'A-1',
    datum: '2026-10-19',
    ende: '2026-10-21',
    titel: 'Dach Berger',
    kolonne: 'K2',
  },
  { record_key: 'A-2', datum: '2026-10-22', ende: '2026-10-22', titel: 'Reparatur', kolonne: 'K1' },
];

function baum(config: Record<string, unknown>, zeilen: unknown[]): ReactElement {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'datum', endColumn: 'ende', titleColumn: 'titel', ...config },
    data_source: { type: 'sql' } as never,
  };
  return kalenderUmgebung(
    createElement(
      'div',
      null,
      createElement(Sonde),
      createElement(
        CalendarElement as ComponentType<never>,
        { element, initialData: zeilen, appId: 7, pageId: 1 } as never
      )
    ),
    { reload: nachladen({ triggerReload }) }
  );
}

async function kalender(config: Record<string, unknown>, zeilen = ZEILEN()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(baum(config, zeilen));
  });
  return container;
}

const wert = () => seite!.getTree().page.elements['plan'];
const balken = (div: HTMLElement, titel: string) =>
  [...div.querySelectorAll<HTMLElement>('[data-testid="calendar-bar"]')].find(
    (b) => b.textContent === titel
  )!;
const klick = (el: Element | null | undefined) =>
  act(() => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

describe('Kalender: Klick auf einen Termin', () => {
  it('vor dem ersten Klick ist nichts gewählt — der Kalender meldet sich selbst an', async () => {
    await kalender({});
    expect(wert()).toMatchObject({ _type: 'calendar', value: null });
    expect((wert()!.rows ?? []).length).toBe(2);
  });

  it('Termin wird Wert, Abhängige laden nach, das Ereignis trägt die Zeile', async () => {
    const div = await kalender({
      onItemClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
    });
    klick(balken(div, 'Reparatur'));
    expect(wert()!.value).toMatchObject({ record_key: 'A-2', titel: 'Reparatur' });
    expect(triggerReload).toHaveBeenCalledWith('plan', expect.anything());
    expect(ereignisse).toEqual([
      {
        name: 'auftrag_oeffnen',
        source: 'plan',
        payload: expect.objectContaining({ record_key: 'A-2' }),
      },
    ]);
    expect(balken(div, 'Reparatur').getAttribute('aria-pressed')).toBe('true');
    expect(balken(div, 'Dach Berger').getAttribute('aria-pressed')).toBe('false');
  });

  it('navigate löst ${row.*} aus dem Termin auf', async () => {
    const div = await kalender({
      onItemClick: { type: 'navigate', url: '/dach/auftraege?auftrag=${row.record_key}' },
    });
    klick(balken(div, 'Dach Berger'));
    expect(JSON.stringify(navigateMock.mock.calls)).toContain('A-1');
  });

  it('ohne onItemClick wird trotzdem gewählt — ein Formular daneben folgt', async () => {
    const div = await kalender({});
    klick(balken(div, 'Dach Berger'));
    expect(wert()!.value).toMatchObject({ record_key: 'A-1' });
    expect(ereignisse).toEqual([]);
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('nach dem Nachladen bleibt der Termin gewählt (über record_key)', async () => {
    const div = await kalender({});
    klick(balken(div, 'Reparatur'));
    const neu = ZEILEN().map((z) =>
      z.record_key === 'A-2' ? { ...z, titel: 'Reparatur Nord' } : z
    );
    await act(async () => {
      root!.render(baum({}, neu));
    });
    expect(balken(div, 'Reparatur Nord').getAttribute('aria-pressed')).toBe('true');
    expect(wert()!.value).toMatchObject({ record_key: 'A-2', titel: 'Reparatur Nord' });
  });
});

describe('Kalender: Klick auf einen Tag', () => {
  it('ohne onDayClick sind Tage keine Knöpfe', async () => {
    const div = await kalender({ view: 'resources', resourceColumn: 'kolonne' });
    expect(div.querySelectorAll('button[data-testid="calendar-day"]')).toHaveLength(0);
  });

  it('neuer Termin ohne Schlüssel: Tag als Beginn und Ende, Ressource der Zeile', async () => {
    const div = await kalender({
      view: 'resources',
      resourceColumn: 'kolonne',
      onDayClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
    });
    // Rows without a data model: K1, K2 — Thursday in K1.
    const k1 = div.querySelectorAll(
      '[data-testid="calendar-resources"] [data-testid="calendar-week"]'
    )[0]!;
    const donnerstag = k1.querySelector('button[data-date="2026-10-22"]');
    expect(donnerstag?.getAttribute('aria-label')).toContain('calendar.newOnFor');
    klick(donnerstag);
    expect(wert()!.value).toEqual({ datum: '2026-10-22', ende: '2026-10-22', kolonne: 'K1' });
    expect(ereignisse.map((e) => e.name)).toEqual(['auftrag_oeffnen']);
    expect(ereignisse[0]!.payload).toEqual({
      datum: '2026-10-22',
      ende: '2026-10-22',
      kolonne: 'K1',
    });
    // A new appointment selects no bar.
    expect(div.querySelectorAll('[data-testid="calendar-bar"][aria-pressed="true"]')).toHaveLength(
      0
    );
  });

  it('in der Woche ohne Ressource nur der Tag', async () => {
    const div = await kalender({
      view: 'week',
      onDayClick: { type: 'navigate', url: '?neu=${row.datum}' },
    });
    klick(div.querySelector('button[data-date="2026-10-23"]'));
    expect(wert()!.value).toEqual({ datum: '2026-10-23', ende: '2026-10-23' });
    expect(JSON.stringify(navigateMock.mock.calls)).toContain('2026-10-23');
  });
});
