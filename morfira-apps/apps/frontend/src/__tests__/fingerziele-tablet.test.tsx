import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DataTableColumn } from '../features/elements/table/DataTable.js';

/**
 * Finding BA13: on the tablet (820 × 1180) the view measured checkboxes of 14–16 px, text links of one
 * line and a “show more” button of 38 px — all below 44 px. Checkboxes and radio buttons get their
 * finger target from one central rule in `index.css` (a native box cannot grow without its drawing
 * growing too); links and the button get tablet variants. On the desktop nothing changes.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const CSS = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
/** The block of the tablet media query that draws the boxes. */
const TABLET = (() => {
  const start = CSS.indexOf('@media (pointer: coarse), (width < 64rem) {');
  return start < 0 ? '' : CSS.slice(start);
})();

describe('index.css: Kästchen und Optionsfelder als Fingerziel (BA13)', () => {
  it('gilt am Tablet — mit dem Finger bedient oder schmaler als lg, wie use-breakpoint', () => {
    expect(TABLET).not.toBe('');
  });

  it('44 × 44 px Ziel, 20 px sichtbar, und der Platzbedarf bleibt 20 px', () => {
    const regel = TABLET.slice(0, TABLET.indexOf('}'));
    expect(regel).toContain(
      "[data-optik-generation] :is(input[type='checkbox'], input[type='radio']):not(.sr-only)"
    );
    expect(regel).toContain('appearance: none;');
    expect(regel).toContain('min-width: 2.75rem;');
    expect(regel).toContain('min-height: 2.75rem;');
    // Padding and negative margin are the same: the target grows, the layout does not.
    expect(regel).toContain('padding: 0.75rem;');
    expect(regel).toContain('margin: -0.75rem;');
  });

  it('BA45: das Ziel endet an der Zeile — ein Tipp trifft nie das Kästchen darunter', () => {
    // Rows closer than 44 px (compact table 30 px, tasks 28 px, editor 25 px): the later box covered the lower
    // part of the one above. Up to 32 % of the area ticked the wrong row — in the notebook the wrong task.
    const regel = TABLET.match(
      /\[data-optik-generation\]\s*:is\(([^)]*)\):has\(\s*> :is\(input\[type='checkbox'\], input\[type='radio'\]\):not\(\.sr-only, :focus-visible\)\s*\) \{\s*overflow-y: clip;\s*\}/
    );
    expect(regel).not.toBeNull();
    expect(regel![1]!.split(',').map((x) => x.trim())).toEqual([
      'td',
      'th',
      'li',
      '.cm-line',
      '.cm-md-props-value',
    ]);
  });

  it('BA45: der Tastaturfokus steht am Kästchen, und die Zeile schneidet ihn nicht ab', () => {
    // The clipping rule above excludes `:focus-visible`; in a 25 px editor line the ring lost its lower edge.
    const fokus = TABLET.slice(TABLET.indexOf(':focus-visible {'));
    const block = fokus.slice(0, fokus.indexOf('}'));
    expect(block).toContain('outline: 2px solid var(--fingerziel-haken);');
    expect(block).toContain('outline-offset: calc(-0.75rem + 1px);');
    expect(block).not.toContain('box-shadow');
  });

  it('BA45: auch im Spaltenmenü endet das Ziel am eigenen Eintrag', () => {
    const quelle = readFileSync(
      resolve(process.cwd(), 'src/features/elements/table/TableElement.tsx'),
      'utf8'
    );
    const menue = quelle.slice(quelle.indexOf('{showColumnsMenu && ('));
    const eintrag = menue.slice(menue.indexOf('<label'), menue.indexOf('<input'));
    expect(eintrag).toContain('overflow-y-clip');
  });

  it('die Farbe: Generation 1 das bisherige Blau, ab 2 die Akzentlinie — gesetzt am Wrapper', () => {
    expect(CSS).toMatch(
      /\[data-optik-generation\] \{\s*--fingerziel-haken: var\(--color-blue-600\);\s*\}/
    );
    expect(CSS).toMatch(
      /\[data-optik-generation\]:not\(\[data-optik-generation='0'\], \[data-optik-generation='1'\]\) \{\s*--fingerziel-haken: var\(--accent-linie, var\(--app-accent, #2563eb\)\);/
    );
  });

  it('gewählt, halb gewählt, gesperrt und Tastaturfokus sind gezeichnet', () => {
    expect(TABLET).toContain(':is(:checked, :indeterminate)');
    expect(TABLET).toContain("input[type='radio']:not(.sr-only):checked");
    expect(TABLET).toContain(':disabled');
    expect(TABLET).toContain(':focus-visible');
  });
});

type Zeile = { patient: string };
const COLUMNS: DataTableColumn<Zeile>[] = [
  { id: 'patient', header: 'patient', cell: (r) => r.patient, accessor: (r) => r.patient },
];

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('Auswahlspalte der Tabelle am Tablet (BA13)', () => {
  it('das 20-px-Kästchen steht mittig in der unveränderten 32-px-Spalte', async () => {
    const { default: DataTable } = await import('../features/elements/table/DataTable.js');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        createElement(DataTable<Zeile>, {
          data: [{ patient: 'Albrecht' }],
          columns: COLUMNS,
          pagination: false,
          selectable: 'multi',
        })
      )
    );
    const zellen = [...container.querySelectorAll('input[type="checkbox"]')].map((k) =>
      k.closest('td, th')!.className.split(' ')
    );
    expect(zellen).toHaveLength(2);
    for (const z of zellen) {
      expect(z).toEqual(
        expect.arrayContaining(['w-8', 'px-3', 'max-lg:px-1.5', 'pointer-coarse:px-1.5'])
      );
    }
  });
});
