import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// Side-effect: initializes the global i18n instance (English in jsdom) so that `useTranslation()` works.
import '../lib/i18n.js';
import type { ColumnDraft } from '../features/page-editor/table-config/column-draft.js';

/**
 * The button “Formate aus dem Datenmodell übernehmen” (adopt formats from the data model; ADR 0477): it first shows what it
 * would change, writes only on “Übernehmen” (adopt), and a format that is already set stays. With a SQL source
 * it does not appear — the columns do not know their field there.
 */

const zustand = vi.hoisted(() => ({
  ausRecord: true,
  felder: [
    { name: 'status', type: 'select', options: ['neubau', 'in_arbeit'] },
    { name: 'betrag', type: 'number', label: 'Betrag (EUR)' },
    { name: 'termin', type: 'date' },
    { name: 'titel', type: 'text' },
  ] as Array<Record<string, unknown>>,
}));

vi.mock('../features/page-editor/table-config/use-table-config.js', () => ({
  useReadsFromRecordSource: () => zustand.ausRecord,
  useCollectionSchema: () => ({ fields: zustand.felder }),
}));

const { default: FormateAusDatenmodell } =
  await import('../features/page-editor/table-config/FormateAusDatenmodell.js');

let root: Root | null = null;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  zustand.ausRecord = true;
});

function zeige(columns: ColumnDraft[], onApply: (c: ColumnDraft[]) => void) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(FormateAusDatenmodell, { columns, onApply })));
}

const finde = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

const SPALTEN: ColumnDraft[] = [
  { field: 'titel', title: 'Titel' },
  { field: 'status', title: 'Status' },
  { field: 'betrag', title: 'Betrag', formatter: { type: 'number', params: { precision: 0 } } },
  { field: 'termin', title: 'Termin' },
];

describe('Knopf „Formate aus dem Datenmodell übernehmen“', () => {
  it('zeigt zuerst die Vorschau und ändert noch nichts', () => {
    const onApply = vi.fn();
    zeige(SPALTEN, onApply);
    act(() => finde('formate-uebernehmen')!.click());
    const vorschau = finde('formate-vorschau')!.textContent ?? '';
    expect(vorschau).toContain('Status → Badge');
    expect(vorschau).toContain('Termin → Date');
    // `betrag` has a format set — it is not in the preview.
    expect(vorschau).not.toContain('Betrag →');
    expect(finde('formate-hinweis')!.textContent).toContain('neubau, in_arbeit');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('übernimmt auf Klick — Gesetztes bleibt, Text bleibt ohne Format', () => {
    const onApply = vi.fn();
    zeige(SPALTEN, onApply);
    act(() => finde('formate-uebernehmen')!.click());
    act(() => finde('formate-anwenden')!.click());
    expect(onApply).toHaveBeenCalledTimes(1);
    const neu = onApply.mock.calls[0]![0] as ColumnDraft[];
    expect(neu[0]).toEqual({ field: 'titel', title: 'Titel' });
    expect(neu[1]!.formatter).toEqual({ type: 'badge' });
    expect(neu[2]).toEqual(SPALTEN[2]);
    expect(neu[3]!.formatter).toEqual({ type: 'datetime', params: { dateStyle: 'medium' } });
    expect(finde('formate-vorschau')).toBeNull();
  });

  it('meldet, wenn es nichts zu ergänzen gibt', () => {
    const onApply = vi.fn();
    zeige([{ field: 'titel', title: 'Titel' }], onApply);
    act(() => finde('formate-uebernehmen')!.click());
    expect(finde('formate-vorschau')).toBeNull();
    expect(container.textContent).toContain('Nothing to add');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('erscheint nicht bei einer SQL-Quelle', () => {
    zustand.ausRecord = false;
    zeige(SPALTEN, vi.fn());
    expect(finde('formate-uebernehmen')).toBeNull();
  });
});
