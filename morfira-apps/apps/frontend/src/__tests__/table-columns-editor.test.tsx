import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
import '../lib/i18n.js';
import {
  mergeDataSourceColumns,
  type ColumnDraft,
} from '../features/page-editor/table-config/column-draft.js';
import ColumnFieldSelect from '../features/page-editor/table-config/ColumnFieldSelect.js';
import TableColumnsEditor from '../features/page-editor/TableColumnsEditor.js';

/**
 * The column editor's promises that one cannot see from it:
 *
 * “Read columns” **adds**, it does not overwrite — otherwise a second click would cost every
 * formatting, every title and every edit tick that was set. The field selection stays
 * **permeable**: A computed column or an SQL alias is in no data source, but may still
 * be entered. And the **order** is the column order of the running table — it must also be
 * changeable without a mouse.
 */

describe('mergeDataSourceColumns', () => {
  it('ergänzt fehlende Felder und lässt vorhandene Spalten unangetastet', () => {
    const columns: ColumnDraft[] = [
      { field: 'nr', title: 'Belegnummer', width: 120, edit: { editable: true } },
    ];
    const merged = mergeDataSourceColumns(columns, [
      { name: 'nr', label: 'Nr' },
      { name: 'betrag', label: 'Betrag' },
    ]);

    expect(merged.columns).toHaveLength(2);
    expect(merged.added).toBe(1);
    // The existing column keeps title, width and edit defaults — even if the
    // data model reports a different label for the same field.
    expect(merged.columns[0]).toEqual(columns[0]);
    expect(merged.columns[1]).toEqual({ field: 'betrag', title: 'Betrag' });
  });

  it('nimmt den Feldnamen als Titel, wenn das Datenmodell keine Beschriftung kennt', () => {
    expect(mergeDataSourceColumns([], [{ name: 'kunde_id' }]).columns).toEqual([
      { field: 'kunde_id', title: 'kunde_id' },
    ]);
  });

  it('ist wiederholbar: ein zweiter Lauf ohne neue Felder ändert nichts', () => {
    const fields = [
      { name: 'a' },
      {
        name: 'b',
        column: { field: 'b', title: 'B', edit: { editable: true, inputType: 'number' } },
      },
    ];
    const once = mergeDataSourceColumns([], fields).columns;
    expect(mergeDataSourceColumns(once, fields)).toEqual({ columns: once, added: 0, completed: 0 });
  });

  it('legt ein doppelt gemeldetes Feld nur einmal an', () => {
    expect(mergeDataSourceColumns([], [{ name: 'a' }, { name: 'a' }]).columns).toHaveLength(1);
  });
});

/**
 * “Edit” is read along (ADR 0200). The case that triggered the task: The columns
 * were long there — “Read columns” reported “all fields created” and left out the edit
 * defaults that saving needs.
 */
describe('mergeDataSourceColumns: Bearbeiten aus dem Datenmodell', () => {
  const betrag = {
    name: 'betrag',
    column: {
      field: 'betrag',
      title: 'Betrag',
      filter: { type: 'number' },
      edit: { editable: true, inputType: 'number', required: true },
    },
  };

  it('ergänzt eine vorhandene Spalte ohne Bearbeiten um die abgeleiteten Vorgaben', () => {
    const merged = mergeDataSourceColumns([{ field: 'betrag', title: 'Summe' }], [betrag]);
    expect(merged.completed).toBe(1);
    expect(merged.columns[0]).toEqual({
      field: 'betrag',
      title: 'Summe',
      edit: { editable: true, inputType: 'number', required: true },
    });
  });

  it('füllt nur, was fehlt — Gesetztes in den Vorgaben gewinnt', () => {
    const merged = mergeDataSourceColumns(
      [{ field: 'betrag', title: 'Summe', edit: { editable: true, inputType: 'text' } }],
      [betrag]
    );
    expect(merged.columns[0]!.edit).toEqual({
      editable: true,
      inputType: 'text',
      required: true,
    });
  });

  it('lässt eine bewusst abgeschaltete Spalte aus', () => {
    const columns: ColumnDraft[] = [{ field: 'betrag', edit: { editable: false } }];
    const merged = mergeDataSourceColumns(columns, [betrag]);
    expect(merged.completed).toBe(0);
    expect(merged.columns).toEqual(columns);
  });

  it('ersetzt die alte, wirkungslose Form `edit: { type }`', () => {
    const alt = { field: 'betrag', edit: { type: 'number' } } as unknown as ColumnDraft;
    const merged = mergeDataSourceColumns([alt], [betrag]);
    expect(merged.columns[0]!.edit).toEqual({
      editable: true,
      inputType: 'number',
      required: true,
    });
  });

  it('übernimmt Filter und Format einer vorhandenen Spalte nicht — dort ist „leer" oft gewollt', () => {
    const merged = mergeDataSourceColumns([{ field: 'betrag' }], [betrag]);
    expect(merged.columns[0]).not.toHaveProperty('filter');
  });

  it('erkennt eine Beziehung an ihrer Label-Spalte und legt sie nicht ein zweites Mal an', () => {
    const kunde = { name: 'kunde', column: { field: 'kunde_label', title: 'Kunde' } };
    const once = mergeDataSourceColumns([], [kunde]).columns;
    const twice = mergeDataSourceColumns(once, [kunde]);
    expect(twice.columns).toHaveLength(1);
    expect(twice.added).toBe(0);
  });
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

/**
 * React remembers the last rendered value of a controlled field on the DOM node. A
 * plain `input.value = …` bypasses this record, the following event counts as “nothing changed”
 * and the handler never runs. Via the native setter the record stays consistent.
 */
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Test shell: holds the field value so that the selection demonstrably takes effect via state. */
function Probe({
  initial,
  fields,
}: {
  initial: string;
  fields: { name: string; label?: string }[];
}) {
  const [value, setValue] = useState(initial);
  return createElement(
    'div',
    null,
    createElement(ColumnFieldSelect, { value, fields, isLoading: false, onChange: setValue }),
    createElement('output', null, value)
  );
}

const select = () => container.querySelector('select') as HTMLSelectElement | null;
const textInput = () => container.querySelector('input') as HTMLInputElement | null;
const chosen = () => container.querySelector('output')?.textContent;

describe('ColumnFieldSelect', () => {
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('bietet die Felder der Datenquelle zur Auswahl an', () => {
    mount(
      createElement(Probe, {
        initial: '',
        fields: [{ name: 'nr', label: 'Belegnummer' }, { name: 'betrag' }],
      })
    );

    const options = [...select()!.options].map((o) => o.textContent);
    expect(options).toContain('Belegnummer (nr)');
    expect(options).toContain('betrag');

    act(() => {
      select()!.value = 'betrag';
      select()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(chosen()).toBe('betrag');
    // A known field needs no text field next to it.
    expect(textInput()).toBeNull();
  });

  it('zeigt einen Wert, den die Datenquelle nicht kennt, weiter als Text', () => {
    mount(createElement(Probe, { initial: 'summe_berechnet', fields: [{ name: 'nr' }] }));

    expect(textInput()?.value).toBe('summe_berechnet');
    act(() => type(textInput()!, 'summe_neu'));
    expect(chosen()).toBe('summe_neu');
  });

  it('bleibt ohne Feldliste ein reines Textfeld — ein leeres Dropdown wäre eine Sackgasse', () => {
    mount(createElement(Probe, { initial: 'nr', fields: [] }));

    expect(select()).toBeNull();
    expect(textInput()?.value).toBe('nr');
  });
});

describe('TableColumnsEditor — Reihenfolge', () => {
  let saved: ColumnDraft[] | null;

  /** Without a selected element the store has no app — the field query stays off. */
  function mountEditor(columns: ColumnDraft[]) {
    saved = null;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(
      createElement(
        QueryClientProvider,
        { client },
        createElement(TableColumnsEditor, {
          value: columns,
          onChange: (v: unknown) => {
            saved = v as ColumnDraft[];
          },
        })
      )
    );
  }

  const buttonsWith = (label: string) =>
    [...container.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === label);

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('gibt jeder Spalte einen Griff zum Ziehen', () => {
    mountEditor([{ field: 'a' }, { field: 'b' }, { field: 'c' }]);
    expect(buttonsWith('Drag to reorder')).toHaveLength(3);
  });

  it('verschiebt eine Spalte auch ohne Maus — der Griff ist nicht der einzige Weg', () => {
    mountEditor([{ field: 'a' }, { field: 'b', title: 'B' }, { field: 'c' }]);

    act(() => buttonsWith('Move down')[0]!.click());
    expect(saved!.map((c) => c.field)).toEqual(['b', 'a', 'c']);
    // Moving is not editing: the column travels with everything attached to it.
    expect(saved![0]).toEqual({ field: 'b', title: 'B' });

    act(() => buttonsWith('Move up')[2]!.click());
    expect(saved!.map((c) => c.field)).toEqual(['a', 'c', 'b']);
  });

  it('sperrt die Pfeile an den Rändern', () => {
    mountEditor([{ field: 'a' }, { field: 'b' }]);
    expect(buttonsWith('Move up')[0]!.disabled).toBe(true);
    expect(buttonsWith('Move down')[1]!.disabled).toBe(true);
  });
});

/**
 * A selected column is at the top of the properties panel with its beginning. Before, nothing scrolled
 * on selecting: The previously open column collapsed, the content slid up, and one saw
 * other columns or the next slot instead of the selected one.
 */
describe('TableColumnsEditor — Anwählen rollt zur Spalte', () => {
  const original = HTMLElement.prototype.getBoundingClientRect;
  let panel: HTMLDivElement;

  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = original;
    act(() => root.unmount());
    container.remove();
  });

  function mountInPanel(columns: ColumnDraft[]) {
    // The panel scrolls: overflowing, with `overflow-y: auto` — like the editor's sidebar.
    panel = document.createElement('div');
    panel.style.overflowY = 'auto';
    Object.defineProperty(panel, 'scrollHeight', { value: 2000 });
    Object.defineProperty(panel, 'clientHeight', { value: 600 });
    panel.scrollTop = 0;
    document.body.appendChild(panel);
    container = document.createElement('div');
    panel.appendChild(container);
    root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(TableColumnsEditor, { value: columns, onChange: () => {} })
        )
      )
    );
    // The panel begins at 100 px, column n sits at 300 + n·100 px.
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const index = this.getAttribute('data-column-index');
      const top = this === panel ? 100 : index !== null ? 300 + Number(index) * 100 : 0;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 } as DOMRect;
    };
  }

  const toggles = () => [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')];

  it('setzt den Anfang der angewählten Spalte an den oberen Rand des Panels', () => {
    mountInPanel([{ field: 'a' }, { field: 'b' }, { field: 'c' }]);
    act(() => toggles()[2]!.click());
    // 300 + 2·100 − 100 (Panel) − 4 (Luft) = 396
    expect(panel.scrollTop).toBe(396);
    expect(toggles()[2]!.getAttribute('aria-expanded')).toBe('true');
  });

  it('rollt beim Zuklappen nicht', () => {
    mountInPanel([{ field: 'a' }, { field: 'b' }]);
    act(() => toggles()[1]!.click());
    panel.scrollTop = 50;
    act(() => toggles()[1]!.click());
    expect(panel.scrollTop).toBe(50);
  });
});
