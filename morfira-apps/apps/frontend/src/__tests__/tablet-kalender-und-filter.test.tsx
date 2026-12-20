import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';
import type { DataTableColumn } from '../features/elements/table/DataTable.js';

/**
 * ADR 0410 (physio demo PH9): On the tablet in the treatment room, the calendar's “Zurück”, “Weiter”, “Heute”
 * (back, next, today) measured 24–32 px, and the filter fields in the table header stayed 24 px tall with `options.touch`.
 * Now both grow to 44 px with “Für Tablet” (for tablet) — and stay as they were without the option.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

const { kalenderUmgebung } = await import('./kalender-umgebung.js');
const { default: CalendarElement } =
  await import('../features/elements/calendar/CalendarElement.js');
const { default: DataTable } = await import('../features/elements/table/DataTable.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

async function kalender(config: Record<string, unknown>): Promise<HTMLDivElement> {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'b', titleColumn: 't', ...config },
    data_source: { type: 'sql' } as never,
  };
  await act(async () => {
    root!.render(
      kalenderUmgebung(
        createElement(
          CalendarElement as ComponentType<never>,
          {
            element,
            initialData: [{ b: '2026-11-06', t: 'KG' }],
            appId: 7,
            pageId: 1,
          } as never
        )
      )
    );
  });
  return container!;
}

const leiste = (div: HTMLElement) => [
  div.querySelector('[aria-label="calendar.previous"]')!,
  div.querySelector('[aria-label="calendar.next"]')!,
  div.querySelector('[data-testid="calendar-today"]')!,
  div.querySelector('[data-testid="calendar-view-month"]')!,
];

describe('Kalender „Für Tablet“', () => {
  it('Zurück, Weiter, Heute und die Ansichtswahl sind mit touch fingergroß', async () => {
    const div = await kalender({ touch: true });
    for (const k of leiste(div)) expect(k.className).toContain('min-h-11');
  });

  it('ohne touch bleiben sie, wie sie waren', async () => {
    const div = await kalender({});
    for (const k of leiste(div)) expect(k.className).not.toContain('min-h-11');
  });
});

type Zeile = { patient: string };
const COLUMNS: DataTableColumn<Zeile>[] = [
  {
    id: 'patient',
    header: 'patient',
    cell: (r) => r.patient,
    accessor: (r) => r.patient,
    filter: { type: 'text' },
  },
];

describe('Filterfelder im Tabellenkopf mit options.touch', () => {
  const filterFeld = (touch: boolean) => {
    act(() =>
      root!.render(
        createElement(DataTable<Zeile>, {
          data: [{ patient: 'Albrecht' }],
          columns: COLUMNS,
          pagination: false,
          touch,
        })
      )
    );
    return container!.querySelector('thead input') as HTMLInputElement | null;
  };

  it('ist mit touch 44 px hoch, ohne touch 24 px', () => {
    expect(filterFeld(true)!.className).toContain('h-11');
    expect(filterFeld(false)!.className).toContain('h-6');
  });
});
