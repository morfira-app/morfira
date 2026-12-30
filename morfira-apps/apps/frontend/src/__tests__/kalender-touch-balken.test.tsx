import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * Finding BA12: With “Für Tablet” (`touch`) only the toolbar grew to finger size — the appointment bars
 * stayed 13 px high with a cut-off title, and the active view was dark gray regardless of the app's accent.
 * Now the bars are at least 44 px and wrap; the weeks take the height of their bars instead of letting the
 * lanes overlap. The active view reads the accent from look generation 2 on; generation 1 keeps the gray.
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
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
const { akzentStelle } = await import('../features/elements/akzent.js');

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

async function kalender(
  config: Record<string, unknown>,
  generation?: number
): Promise<HTMLDivElement> {
  // Today's month, so the appointment is visible in the month grid without paging.
  const heute = new Date();
  const tag = `${heute.getFullYear()}-${String(heute.getMonth() + 1).padStart(2, '0')}-10`;
  const element: Partial<PageElement> = {
    id: 1,
    ref_name: 'plan',
    element_type: 'calendar',
    config: { dateColumn: 'b', titleColumn: 't', ...config },
    data_source: { type: 'sql' } as never,
  };
  const kal = createElement(
    CalendarElement as ComponentType<never>,
    {
      element,
      initialData: [{ b: tag, t: 'Dachrinne erneuern bei Familie Müller' }],
      appId: 7,
      pageId: 1,
    } as never
  );
  const baum: ReactElement =
    generation === undefined
      ? kal
      : createElement(OptikGenerationBereich, { generation, children: kal });
  await act(async () => {
    root!.render(kalenderUmgebung(baum));
  });
  return container!;
}

const balken = (div: HTMLElement) =>
  div.querySelector<HTMLButtonElement>('[data-testid="calendar-bar"]')!;

describe('Kalender „Für Tablet“: Terminbalken (BA12)', () => {
  it('mit touch sind die Balken fingergroß und brechen um statt abzuschneiden', async () => {
    const b = balken(await kalender({ touch: true }));
    expect(b.className).toContain('min-h-11');
    expect(b.className).toContain('text-xs');
    expect(b.className).not.toContain('truncate');
    expect(b.className).not.toContain('text-[10px]');
    expect(b.querySelector('span')!.className).toContain('line-clamp-3');
    expect(b.textContent).toBe('Dachrinne erneuern bei Familie Müller');
  });

  it('mit touch nehmen die Wochen ihre Balkenhöhe und der Monat rollt, statt Spuren zu überlagern', async () => {
    const div = await kalender({ touch: true });
    const monat = div.querySelector<HTMLElement>('[data-testid="calendar-month"]')!;
    expect(monat.className).toContain('grid-rows-[repeat(6,minmax(min-content,1fr))]');
    expect(monat.className).toContain('overflow-y-auto');
    const woche = div.querySelector<HTMLElement>('[data-testid="calendar-week"]')!;
    expect(woche.style.gridTemplateRows).toBe('auto repeat(3, auto) 1fr');
  });

  it('ohne touch bleibt der Balken, wie er war', async () => {
    const div = await kalender({});
    const b = balken(div);
    for (const k of ['text-[10px]', 'leading-tight', 'px-1', 'truncate']) {
      expect(b.className.split(' ')).toContain(k);
    }
    expect(b.className).not.toContain('min-h-11');
    expect(b.querySelector('span')).toBeNull();
    const monat = div.querySelector<HTMLElement>('[data-testid="calendar-month"]')!;
    expect(monat.className).toContain('grid-rows-6');
    expect(monat.className).not.toContain('overflow-y-auto');
    const woche = div.querySelector<HTMLElement>('[data-testid="calendar-week"]')!;
    expect(woche.style.gridTemplateRows).toBe('auto repeat(3, minmax(0, auto)) 1fr');
  });
});

describe('Kalender: aktive Ansicht im Akzent (BA12)', () => {
  const aktiv = (div: HTMLElement) =>
    div.querySelector<HTMLButtonElement>('[data-testid="calendar-view-month"]')!;

  it('ohne Anbieter und in Generation 1 das bisherige Dunkelgrau', async () => {
    const grau = 'bg-gray-700 text-white dark:bg-gray-200 dark:text-gray-900';
    expect(akzentStelle('ansichtAktiv', 1)).toBe(grau);
    expect(aktiv(await kalender({})).className).toContain(grau);
    expect(aktiv(await kalender({}, 1)).className).toContain(grau);
  });

  it('ab Generation 2 die Akzentfläche mit Kante, kein Grau', async () => {
    const k = aktiv(await kalender({}, 2)).className;
    expect(k).toContain('bg-[var(--app-accent,#2563eb)]');
    expect(k).toContain('text-[var(--accent-contrast,#fff)]');
    expect(k).toContain('inset-ring-[var(--accent-kante,transparent)]');
    expect(k).not.toContain('bg-gray-700');
  });

  it('die nicht gewählte Ansicht bleibt neutral', async () => {
    const woche = (await kalender({}, 2)).querySelector<HTMLButtonElement>(
      '[data-testid="calendar-view-week"]'
    )!;
    expect(woche.getAttribute('aria-pressed')).toBe('false');
    expect(woche.className).not.toContain('--app-accent');
  });
});
