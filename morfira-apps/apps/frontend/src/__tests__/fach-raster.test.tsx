import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0370 — width in the slot. The five containers lay out their children via the same shell: without a
 * narrower child **exactly as before** (control check, spike V1), with `slotSpan` in the 12-column grid including
 * wrapping by slot width or as a share in `grid`/`row`. jsdom does not see the geometry itself —
 * here stands the structure that carries it.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
// The child itself is irrelevant here — only which shell it gets.
vi.mock('../features/elements/ElementChild.js', () => ({
  default: ({
    elementId,
    huelle,
  }: {
    elementId: number;
    huelle?: { className?: string; style?: Record<string, string> };
  }) =>
    createElement('div', {
      'data-kind': elementId,
      className: huelle?.className ? `min-w-0 ${huelle.className}` : 'min-w-0',
      style: huelle?.style,
    }),
}));
vi.mock('../features/page-viewer/reload-context.js', () => ({
  useReloadContext: () => ({ triggerReloadMany: () => {} }),
  childRows: () => [],
}));
vi.mock('../features/page-context/use-element-value.js', () => ({
  useResolvedTemplate: (s: string) => s,
}));
vi.mock('../features/page-context/use-page-context.js', () => ({
  usePageContext: () => ({ getTree: () => ({ page: { elements: {} } }), bus: { emit: () => {} } }),
}));

const { default: TabsElement } = await import('../features/elements/tabs/TabsElement.js');
const { default: WizardElement } = await import('../features/elements/wizard/WizardElement.js');
const { default: ContainerElement } =
  await import('../features/elements/container/ContainerElement.js');
const { default: FormElement } = await import('../features/elements/form/FormElement.js');
const { zeilenKind } = await import('../features/elements/fach-raster.js');

let host: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  delete (window as unknown as Record<string, unknown>)['__appHubPageElements'];
});

/** Children 11, 12, 13 with the given widths (`undefined` = none). */
function seite(spans: Array<number | undefined>) {
  (window as unknown as Record<string, unknown>)['__appHubPageElements'] = spans.map((s, i) => ({
    id: 11 + i,
    element_type: 'input',
    config: s === undefined ? { label: 'F' } : { label: 'F', slotSpan: s },
  }));
}

function rendere(Comp: ComponentType<never>, type: string, config: Record<string, unknown>) {
  const element = { id: 1, element_type: type, config } as unknown as PageElement;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Comp, { element, appId: 1, pageId: 1 } as never)));
  const kinder = [...host.querySelectorAll<HTMLElement>('[data-kind]')];
  return { fach: kinder[0]!.parentElement!, kinder };
}

const KINDER = [11, 12, 13];

describe('gestapelte Fächer (Reiter, Assistent)', () => {
  for (const [name, Comp, type, config] of [
    ['Reiter', TabsElement, 'tabs', { tabs: [{ label: 'A', children: KINDER }] }],
    ['Assistent', WizardElement, 'wizard', { steps: [{ label: 'A', children: KINDER }] }],
  ] as const) {
    it(`${name}: ohne Breiten untereinander wie vorher`, () => {
      seite([undefined, 12, undefined]);
      const { fach, kinder } = rendere(Comp as never, type, config);
      expect(fach.className).toContain('flex flex-col');
      expect(fach.className).not.toContain('grid');
      expect(fach.className).not.toContain('@container');
      for (const k of kinder) expect(k.className).toBe('min-w-0');
    });

    it(`${name}: ein schmaleres Kind macht das Fach zum Raster mit Umbruch`, () => {
      seite([8, 4, undefined]);
      const { fach, kinder } = rendere(Comp as never, type, config);
      expect(fach.className).toContain('@container grid grid-cols-12 content-start');
      expect(kinder[0]!.className).toContain('col-span-12 @lg:col-span-8 @3xl:col-span-8');
      // Below 48 rem a third becomes a half, below 32 rem everything is full.
      expect(kinder[1]!.className).toContain('col-span-12 @lg:col-span-6 @3xl:col-span-4');
      expect(kinder[2]!.className).toBe('min-w-0 col-span-12');
    });
  }
});

describe('Container und Formular behalten ihr Layout', () => {
  it('Container `column` ohne Breiten: wie vorher', () => {
    seite([undefined, undefined, undefined]);
    const { fach, kinder } = rendere(ContainerElement as never, 'container', {
      layout: 'column',
      children: KINDER,
    });
    expect(fach.className).toBe('flex flex-col h-full w-full');
    for (const k of kinder) expect(k.getAttribute('style')).toBeNull();
  });

  it('Container `grid` mit drei Spalten: „Halb" bleibt halb (gerundet), „Voll" füllt', () => {
    seite([6, 12, undefined]);
    const { kinder } = rendere(ContainerElement as never, 'container', {
      layout: 'grid',
      gridCols: 4,
      children: KINDER,
    });
    expect(kinder[0]!.style.gridColumn).toBe('span 2 / span 2');
    expect(kinder[1]!.style.gridColumn).toBe('span 4 / span 4');
    expect(kinder[2]!.style.gridColumn).toBe('');
  });

  it('Formular `row`: Grundbreite als Anteil samt Abstand', () => {
    seite([6, undefined, undefined]);
    const { kinder } = rendere(FormElement as never, 'form', { children: KINDER, gap: 12 });
    // jsdom rewrites the calculation (`calc(-12px + 0.5*(100% + 12px))`) — the same is meant.
    expect(kinder[0]!.style.flex).toMatch(/^0 0 calc\(/);
    expect(kinder[0]!.style.flex).toContain('100% + 12px');
    expect(zeilenKind(6, 12).style?.flex).toBe('0 0 calc((100% + 12px) * 6 / 12 - 12px)');
    expect(kinder[1]!.getAttribute('style')).toBeNull();
  });
});

describe('Ausrichtung neben beschrifteten Feldern (ADR 0371)', () => {
  function seiteMitKnopf(spans: [number, number, number]) {
    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = [
      { id: 11, element_type: 'input', config: { label: 'ISBN', slotSpan: spans[0] } },
      { id: 12, element_type: 'button', config: { label: 'Daten laden', slotSpan: spans[1] } },
      { id: 13, element_type: 'button', config: { label: 'Speichern', slotSpan: spans[2] } },
    ];
  }
  const reiter = { tabs: [{ label: 'A', children: KINDER }] };

  it('„Bücher" (8 + 4): breit neben der ISBN, nach dem Umbruch allein — kein Versatz', () => {
    seiteMitKnopf([8, 4, 12]);
    const { kinder } = rendere(TabsElement as never, 'tabs', reiter);
    expect(kinder[1]!.className).toContain('@3xl:pt-6');
    expect(kinder[1]!.className).not.toContain('@lg:pt-6');
    // The button in a row of its own never shifts.
    expect(kinder[2]!.className).not.toContain('pt-6');
  });

  it('6 + 4 bleibt auch nach dem Umbruch eine Zeile: Versatz ab @lg', () => {
    seiteMitKnopf([6, 4, 12]);
    const { kinder } = rendere(TabsElement as never, 'tabs', reiter);
    expect(kinder[1]!.className).toContain('@lg:pt-6');
    expect(kinder[1]!.className).not.toContain('@3xl:pt-0');
  });

  it('der Reiter-Inhalt lässt dem Fokus-Ring Platz', () => {
    seiteMitKnopf([8, 4, 12]);
    const { fach } = rendere(TabsElement as never, 'tabs', reiter);
    expect(fach.className).toContain('px-0.5');
    expect(fach.className).toContain('pb-0.5');
  });
});

/**
 * ADR 0512 — the table fills the slot. On “Filme” (movies; app “Listen”) the film list stood in a
 * tab and became as tall as its 841 rows: the slot scrolled instead of the table, its header
 * (`sticky` in its own scroll area) wandered away with it. Measured in the browser; jsdom sees only the
 * structure that carries it.
 */
describe('Die Tabelle füllt den Rest eines gestapelten Fachs (ADR 0512)', () => {
  function seiteMit(kinder: Array<{ type: string; config?: Record<string, unknown> }>) {
    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = kinder.map((k, i) => ({
      id: 11 + i,
      element_type: k.type,
      config: k.config ?? {},
    }));
  }
  const reiter = { tabs: [{ label: 'A', children: KINDER }] };

  for (const [name, Comp, type, config] of [
    ['Reiter', TabsElement, 'tabs', reiter],
    ['Assistent', WizardElement, 'wizard', { steps: [{ label: 'A', children: KINDER }] }],
    ['Container `column`', ContainerElement, 'container', { layout: 'column', children: KINDER }],
  ] as const) {
    it(`${name}: die Tabelle füllt, die Felder daneben behalten ihre Höhe`, () => {
      seiteMit([{ type: 'input' }, { type: 'table' }, { type: 'button' }]);
      const { fach, kinder } = rendere(Comp as never, type, config);
      expect(fach.className).toContain('flex flex-col');
      expect(kinder[0]!.className).toBe('min-w-0');
      expect(kinder[1]!.className).toBe('min-w-0 flex-1 min-h-0');
      expect(kinder[2]!.className).toBe('min-w-0');
    });
  }

  it('Gegenprobe: eine Karten-Liste hat keinen eigenen Scrollbereich und füllt nicht', () => {
    seiteMit([{ type: 'table', config: { options: { cards: true } } }, { type: 'input' }]);
    const { kinder } = rendere(TabsElement as never, 'tabs', reiter);
    expect(kinder[0]!.className).toBe('min-w-0');
  });

  it('Gegenprobe: im 12er-Raster (ein schmaleres Kind) bleibt die Tabelle bei ihrer Spalte', () => {
    seiteMit([{ type: 'input', config: { slotSpan: 6 } }, { type: 'table' }, { type: 'button' }]);
    const { fach, kinder } = rendere(TabsElement as never, 'tabs', reiter);
    expect(fach.className).toContain('grid grid-cols-12');
    expect(kinder[1]!.className).not.toContain('flex-1');
  });
});
