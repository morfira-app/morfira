import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataTableColumn, DataTableProps } from '../features/elements/table/DataTable.js';

/**
 * A long word wraps in its cell (ADR 0297, finding D34).
 *
 * With fixed column widths “Flachdachpfanne” ran over “640” into the neighboring cell. The geometry
 * is measured by the browser acceptance check; what is secured here is that every data and draft cell
 * carries the wrap rule — and that it does not change the minimum width (`break-word`, not `anywhere`, no
 * hyphenation), so that “Browser entscheidet” (browser decides) keeps measuring as before.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { default: DataTable, CELL_WRAP } = await import('../features/elements/table/DataTable.js');

type Material = { name: string; bestand: string };
const spalte = (id: keyof Material): DataTableColumn<Material> => ({
  id,
  header: id,
  cell: (r) => r[id],
  accessor: (r) => r[id],
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function mount(props: Partial<DataTableProps<Material>> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(DataTable<Material>, {
        data: [{ name: 'Flachdachpfanne', bestand: '640' }],
        columns: [spalte('name'), spalte('bestand')],
        pagination: false,
        ...props,
      })
    )
  );
}

describe('Zellumbruch (D34)', () => {
  it('bricht in jeder Datenzelle', () => {
    mount();
    const zellen = [...container!.querySelectorAll('tbody td')];
    expect(zellen).toHaveLength(2);
    for (const td of zellen) expect(td.className).toContain(CELL_WRAP);
  });

  it('bricht auch in der Entwurfszeile', () => {
    mount({ draftRow: { cell: () => 'Flachdachpfannenaufsatz' } });
    const zellen = [...container!.querySelectorAll('tr[data-draft-row] td')];
    expect(zellen.length).toBeGreaterThan(0);
    for (const td of zellen) expect(td.className).toContain(CELL_WRAP);
  });

  it('lässt die Mindestbreite in Ruhe', () => {
    expect(CELL_WRAP).toContain('overflow-wrap:break-word');
    expect(CELL_WRAP).not.toMatch(/anywhere|hyphens|break-all/);
  });
});
