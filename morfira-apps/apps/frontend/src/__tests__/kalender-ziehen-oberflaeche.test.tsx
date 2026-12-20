import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, useEffect, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0305 — rendered: A draggable calendar writes the new range (and the new resource)
 * through the record path into the target table, with the mapping “source column → table field”;
 * the bar sits at its new place immediately, a failure brings it back and says why. Without a
 * write target nothing is draggable.
 *
 * jsdom has no geometry — which cell is under the pointer, dnd-kit does not know here. The
 * drag events therefore come by hand from the intercepted `DndContext`; the browser checks the
 * real dragging.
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
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { kalenderUmgebung } = await import('./kalender-umgebung.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let ereignisse: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 20, 12, 0, 0)); // Dienstag, KW 43
  postMock.mockReset();
  postMock.mockResolvedValue({ data: {} });
  dnd.props = null;
  dnd.draggables.clear();
  ereignisse = [];
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.useRealTimers();
});

function Sonde(): ReactElement | null {
  const ctx = usePageContext();
  useEffect(() => ctx.bus.on('custom', (e) => void ereignisse.push(e.name)), [ctx]);
  return null;
}

// Like the demo: SQL source with renamed columns (`datum` instead of `termin_start`).
const ZEILEN = [
  {
    record_key: 'A-1',
    datum: '2026-10-19',
    ende: '2026-10-21',
    titel: 'Dach Berger',
    kolonne: 'K2',
  },
  { record_key: 'A-2', datum: '2026-10-22', ende: '2026-10-22', titel: 'Reparatur', kolonne: 'K1' },
];
const ZIEHEN = {
  editable: true,
  targetCollection: 'auftraege',
  startField: 'termin_start',
  endField: 'termin_ende',
};

async function kalender(config: Record<string, unknown>, quelle: unknown = { type: 'sql' }) {
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'datum', endColumn: 'ende', titleColumn: 'titel', ...config },
    data_source: quelle as never,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      kalenderUmgebung(
        createElement(
          'div',
          null,
          createElement(Sonde),
          createElement(
            CalendarElement as ComponentType<never>,
            { element, initialData: ZEILEN, appId: 7, pageId: 1 } as never
          )
        )
      )
    );
  });
  return container;
}

/** Grab an appointment's bar (or its end) and drop it on a day. */
async function ziehen(
  art: 'm' | 'e',
  schluessel: string,
  ziel: { day: string; zeile: string; resource?: string }
) {
  const [, args] = [...dnd.draggables].find(
    ([id]) => id.startsWith(`${art}|`) && id.includes(`|${schluessel}|`)
  )!;
  const active = {
    id: args.id,
    data: { current: args.data },
    rect: { current: { initial: null } },
  };
  await act(async () => {
    dnd.props!.onDragStart!({ active, activatorEvent: null });
  });
  await act(async () => {
    dnd.props!.onDragOver!({ active, over: { id: 'x', data: { current: ziel } } });
  });
  await act(async () => {
    dnd.props!.onDragEnd!({ active, over: { id: 'x', data: { current: ziel } } });
  });
}

const balken = (div: HTMLElement, text: string) =>
  [...div.querySelectorAll<HTMLElement>('[data-testid="calendar-bar"]')].find(
    (b) => b.textContent === text
  );

describe('Kalender ziehen', () => {
  it('ohne Schreibziel ist nichts ziehbar — mit Ziel Balken und Ende-Griff', async () => {
    let div = await kalender({ view: 'week', editable: true });
    expect(div.querySelectorAll('[data-draggable="true"]')).toHaveLength(0);
    expect(div.querySelectorAll('[data-testid="calendar-bar-end"]')).toHaveLength(0);
    act(() => root!.unmount());
    container!.remove();

    div = await kalender({ view: 'week', ...ZIEHEN });
    expect(div.querySelectorAll('[data-draggable="true"]')).toHaveLength(2);
    expect(div.querySelectorAll('[data-testid="calendar-bar-end"]')).toHaveLength(2);
  });

  it('verschieben schreibt Beginn und Ende in die Felder der Zieltabelle und lädt neu', async () => {
    const div = await kalender({ view: 'week', ...ZIEHEN });
    // Grabbed Mon–Wed on Monday, dragged to Thursday
    await ziehen('m', 'A-1', { day: '2026-10-22', zeile: 'w0' });
    expect(postMock).toHaveBeenCalledWith('/api/apps/7/records/auftraege', {
      recordKey: 'A-1',
      data: { termin_start: '2026-10-22', termin_ende: '2026-10-24' },
    });
    expect(ereignisse).toContain('reload');
    // Immediately at the new place: Thursday = column 4, three days
    const b = balken(div, 'Dach Berger')!;
    expect(b.style.gridColumn).toBe('4 / span 3');
  });

  it('mit Arbeitstagen behält der Termin seine Arbeitstage', async () => {
    await kalender({ view: 'week', workdays: [1, 2, 3, 4, 5], ...ZIEHEN });
    await ziehen('m', 'A-1', { day: '2026-10-22', zeile: 'w0' });
    expect(postMock.mock.calls[0]![1]).toEqual({
      recordKey: 'A-1',
      data: { termin_start: '2026-10-22', termin_ende: '2026-10-26' },
    });
  });

  it('in eine andere Ressourcenzeile gezogen bekommt er deren Ressource', async () => {
    await kalender({ view: 'resources', resourceColumn: 'kolonne', ...ZIEHEN });
    await ziehen('m', 'A-1', { day: '2026-10-19', zeile: 'r:K1', resource: 'K1' });
    expect(postMock.mock.calls[0]![1]).toEqual({
      recordKey: 'A-1',
      data: { termin_start: '2026-10-19', termin_ende: '2026-10-21', kolonne: 'K1' },
    });
  });

  it('das Ende ziehen ändert nur das Ende', async () => {
    await kalender({ view: 'week', ...ZIEHEN });
    await ziehen('e', 'A-2', { day: '2026-10-23', zeile: 'w0' });
    expect(postMock.mock.calls[0]![1]).toEqual({
      recordKey: 'A-2',
      data: { termin_start: '2026-10-22', termin_ende: '2026-10-23' },
    });
  });

  it('am alten Platz losgelassen schreibt nichts', async () => {
    await kalender({ view: 'week', ...ZIEHEN });
    await ziehen('m', 'A-1', { day: '2026-10-19', zeile: 'w0' });
    expect(postMock).not.toHaveBeenCalled();
  });

  it('bei einer record-Quelle ist deren Tabelle das Ziel, die Spalten sind die Felder', async () => {
    await kalender({ view: 'week', editable: true }, { type: 'record', collection: 'termine' });
    await ziehen('m', 'A-2', { day: '2026-10-23', zeile: 'w0' });
    expect(postMock).toHaveBeenCalledWith('/api/apps/7/records/termine', {
      recordKey: 'A-2',
      data: { datum: '2026-10-23', ende: '2026-10-23' },
    });
  });

  it('ein Fehlschlag bringt den Balken zurück und sagt warum', async () => {
    postMock.mockRejectedValueOnce(new Error('verboten'));
    const div = await kalender({ view: 'week', ...ZIEHEN });
    await ziehen('m', 'A-1', { day: '2026-10-22', zeile: 'w0' });
    expect(balken(div, 'Dach Berger')!.style.gridColumn).toBe('1 / span 3');
    expect(div.querySelector('[data-testid="calendar-move-error"]')?.textContent).toContain(
      'calendar.moveFailed'
    );
    expect(ereignisse).not.toContain('reload');
  });
});
