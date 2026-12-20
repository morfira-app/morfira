import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
import '../lib/i18n.js';
import DataTable, { type DataTableColumn } from '../features/elements/table/DataTable.js';

/**
 * The promise of the draft row (ADR 0071): It lies **outside** the row model.
 *
 * The obvious way would have been to smuggle the draft in as a data row — and exactly that
 * fails in operation: TanStack Table then sorts, filters and paginates it too. An empty
 * draft falls through every active filter, and with 25 rows per page it ends up somewhere at the back.
 * Plus the second promise: In an **empty** table the draft replaces the “Keine Daten” (no data) message
 * — that is the case in which one creates, and both side by side would be a contradiction.
 */

interface Row {
  nr: string;
}

const columns: DataTableColumn<Row>[] = [
  { id: 'nr', header: 'Nr', accessor: (r) => r.nr, cell: (r) => r.nr },
];

const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({ nr: `R-${i + 1}` }));

const draft = { cell: (columnId: string) => (columnId === 'nr' ? 'ENTWURF' : null) };

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  // React 19 would otherwise report an act() warning on stderr per render.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(node: React.ReactElement): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
  return container;
}

/** The text of the first data row — the draft row included, it is a `<tr>` like any other. */
const firstRowText = (el: HTMLElement) => el.querySelector('tbody tr')?.textContent ?? '';
const rowTexts = (el: HTMLElement) =>
  [...el.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '');

describe('Entwurfszeile im Tabellen-Baustein', () => {
  it('steht oben, unabhängig von der Paginierung', () => {
    const el = render(
      createElement(DataTable<Row>, { data: rows, columns, draftRow: draft, pageSize: 25 })
    );
    expect(firstRowText(el)).toContain('ENTWURF');
    // It is there in addition — the page still shows its 25 rows.
    expect(rowTexts(el).filter((t) => t.includes('R-')).length).toBe(25);
  });

  it('steht unten, wenn so konfiguriert', () => {
    const el = render(
      createElement(DataTable<Row>, {
        data: rows,
        columns,
        draftRow: { ...draft, position: 'bottom' },
        pageSize: 25,
      })
    );
    expect(firstRowText(el)).not.toContain('ENTWURF');
    expect(rowTexts(el).at(-1)).toContain('ENTWURF');
  });

  it('ersetzt in einer leeren Tabelle die Leermeldung', () => {
    const el = render(
      createElement(DataTable<Row>, {
        data: [],
        columns,
        draftRow: draft,
        emptyText: 'Keine Daten',
      })
    );
    expect(el.textContent).toContain('ENTWURF');
    expect(el.textContent).not.toContain('Keine Daten');
  });

  it('zeigt bei leerem Bestand auch die untere Variante — es gibt dort kein „unten"', () => {
    const el = render(
      createElement(DataTable<Row>, {
        data: [],
        columns,
        draftRow: { ...draft, position: 'bottom' },
      })
    );
    expect(el.textContent).toContain('ENTWURF');
  });

  it('bleibt ohne Entwurf beim gewohnten Verhalten', () => {
    const el = render(
      createElement(DataTable<Row>, { data: [], columns, emptyText: 'Keine Daten' })
    );
    expect(el.textContent).toContain('Keine Daten');
    expect(el.textContent).not.toContain('ENTWURF');
  });
});
