import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataTableColumn, DataTableProps } from '../features/elements/table/DataTable.js';
import { rowRecordData } from '../features/elements/table/builtin-actions.js';

/**
 * “Last written by an AI” in the table (ADR 0618, README limitation “what an AI writes into records
 * … is not marked as AI text”): a row the server marks (`_ki`) carries one small mark in its first
 * cell — and the mark is not part of the record's data, so duplicating a row does not carry it on.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { default: DataTable } = await import('../features/elements/table/DataTable.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

type Zeile = { name: string; ort: string; _ki?: boolean };
const columns: DataTableColumn<Zeile>[] = [
  { id: 'name', header: 'Name', cell: (r) => r.name },
  { id: 'ort', header: 'Ort', cell: (r) => r.ort },
];
const Tabelle = DataTable as (props: DataTableProps<Zeile>) => ReturnType<typeof DataTable>;

describe('Merkmal „zuletzt von einer KI geschrieben“ in der Tabelle (ADR 0618)', () => {
  it('steht einmal je markierter Zeile, in der ersten Zelle — sonst nirgends', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(Tabelle, {
          data: [
            { name: 'Meier', ort: 'Ulm', _ki: true },
            { name: 'Huber', ort: 'Bonn' },
          ],
          columns,
        })
      )
    );
    const marken = container.querySelectorAll('[data-testid="row-ki"]');
    expect(marken).toHaveLength(1);
    const zelle = marken[0]!.closest('td')!;
    expect(zelle.textContent).toContain('Meier');
    expect(zelle.textContent).toContain('common.kiBadge');
    expect(marken[0]!.getAttribute('title')).toBe('table.kiWritten');
    expect(zelle.parentElement!.querySelectorAll('td')[0]).toBe(zelle);
  });

  it('gehört zur Zeile, nicht zu den Daten des Datensatzes', () => {
    expect(
      rowRecordData({
        record_key: 'K1',
        _createdAt: 'x',
        _updatedAt: 'y',
        _ki: true,
        name: 'Meier',
      })
    ).toEqual({ name: 'Meier' });
  });
});

describe('Tabelle: automatische Prüfung der Barrierefreiheit (ADR 0622)', () => {
  it('eine Tabelle mit Zeilen hat keine automatisch erkennbaren Barrieren', async () => {
    const { a11yFindings } = await import('./a11y-pruefung.js');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(Tabelle, {
          data: [
            { name: 'Meier', ort: 'Ulm', _ki: true },
            { name: 'Huber', ort: 'Bonn' },
          ],
          columns,
        })
      )
    );
    expect(await a11yFindings(container)).toEqual([]);
  });
});
