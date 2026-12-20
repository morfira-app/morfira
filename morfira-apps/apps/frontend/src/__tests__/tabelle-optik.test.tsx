import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DataTableColumn, DataTableProps } from '../features/elements/table/DataTable.js';

/**
 * The ten looks of the table (ADR 0202).
 *
 * A look is an assignment of the table token set — and only a promise if every
 * token it sets is also read. A token that nobody reads would be a setting without
 * effect, and nobody would notice: The table would simply look a little less different.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { TABLE_LOOKS, TABLE_LOOK_CLASSES, tableLookClass, isTableLook } =
  await import('../features/elements/table/table-looks.js');
const { default: DataTable } = await import('../features/elements/table/DataTable.js');
const { default: TableLookPicker } =
  await import('../features/page-editor/table-config/TableLookPicker.js');

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_TABLE_SRC = readFileSync(join(HERE, '../features/elements/table/DataTable.tsx'), 'utf8');
const SCHEMA_EXPORT = JSON.parse(
  readFileSync(join(HERE, '../../../../db/schema-export/config-schema.json'), 'utf8')
) as {
  fields: { scope: string; field_key: string; definition: { options?: { value: string }[] } }[];
};

const TOKEN_CLASS = /^\[(--table-[a-z-]+):[^\]]+\]$/;

describe('Optiken: die Registry', () => {
  it('kennt genau zehn verschiedene Optiken, Standard ohne Belegung', () => {
    expect(TABLE_LOOKS).toHaveLength(10);
    expect(new Set(TABLE_LOOKS).size).toBe(10);
    expect(Object.keys(TABLE_LOOK_CLASSES).sort()).toEqual([...TABLE_LOOKS].sort());
    expect(TABLE_LOOK_CLASSES.standard).toEqual([]);
  });

  it('jede Optik setzt nur Tabellen-Tokens, und keine gleicht einer anderen', () => {
    const seen = new Set<string>();
    for (const look of TABLE_LOOKS) {
      for (const cls of TABLE_LOOK_CLASSES[look])
        expect(cls, `${look}: ${cls}`).toMatch(TOKEN_CLASS);
      if (look === 'standard') continue;
      expect(TABLE_LOOK_CLASSES[look].length, look).toBeGreaterThanOrEqual(4);
      const key = [...TABLE_LOOK_CLASSES[look]].sort().join(' ');
      expect(seen.has(key), `${look} gleicht einer anderen Optik`).toBe(false);
      seen.add(key);
    }
  });

  it('jedes gesetzte Token wird von DataTable gelesen', () => {
    const tokens = new Set(
      TABLE_LOOKS.flatMap((l) => TABLE_LOOK_CLASSES[l].map((c) => c.match(TOKEN_CLASS)![1]!))
    );
    // What is only read by another token counts through that one: `--table-zebra-on` reads
    // `--table-zebra`, which the look sets itself or “Gestreift” (striped) switches.
    const gelesen = (t: string) =>
      DATA_TABLE_SRC.includes(`var(${t}`) ||
      TABLE_LOOKS.some((l) => TABLE_LOOK_CLASSES[l].some((c) => c.includes(`var(${t})`)));
    for (const token of tokens) expect(gelesen(token), `${token} liest niemand`).toBe(true);
  });

  it('das Schema bietet genau diese Optiken an, in derselben Reihenfolge', () => {
    const field = SCHEMA_EXPORT.fields.find(
      (f) => f.scope === 'element.table' && f.field_key === 'options.look'
    );
    expect(field?.definition.options?.map((o) => o.value)).toEqual([...TABLE_LOOKS]);
  });

  it('Unbekanntes ergibt keine Klasse — statt einer halben Optik', () => {
    expect(isTableLook('quer')).toBe(false);
    expect(tableLookClass('quer')).toBe('');
    expect(tableLookClass(undefined)).toBe('');
    expect(tableLookClass('standard')).toBe('');
  });
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(() => {
  // The registry checks render nothing — then there is nothing to clean up.
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  container = host;
  const r = createRoot(host);
  root = r;
  act(() => r.render(node));
}

type Zeile = { a: string };
const columns: DataTableColumn<Zeile>[] = [{ id: 'a', header: 'A', cell: (r) => r.a }];
/** `createElement` cannot infer the row type of a generic component. */
const Tabelle = DataTable as (props: DataTableProps<Zeile>) => ReturnType<typeof DataTable>;

describe('Optiken: an der Tabelle', () => {
  it('die gewählte Optik steht am Wrapper, ohne Optik keine', () => {
    mount(createElement(Tabelle, { data: [{ a: 'x' }], columns, look: 'card' }));
    const wrapper = container!.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('[--table-frame:1px_solid_var(--edge)]');

    act(() => root!.render(createElement(Tabelle, { data: [{ a: 'x' }], columns })));
    expect((container!.firstElementChild as HTMLElement).className).not.toContain('[--table-');
  });

  it('„Gestreift" am Element gewinnt gegen die Optik — als Inline-Stil am selben Wrapper', () => {
    mount(createElement(Tabelle, { data: [{ a: 'x' }], columns, look: 'zebra', striped: false }));
    const wrapper = container!.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('[--table-zebra:var(--table-zebra-on)]');
    expect(wrapper.style.getPropertyValue('--table-zebra')).toBe('transparent');
  });
});

describe('Optiken: der Wähler', () => {
  const options = TABLE_LOOKS.map((v) => ({ value: v, label: v }));

  /** Expands the tiles — when closed the picker shows only the look's name (ADR 0260). */
  const aufklappen = () =>
    act(() =>
      (
        [...container!.querySelectorAll('button')].find(
          (b) => b.textContent === 'tableLook.change'
        ) as HTMLButtonElement
      ).click()
    );

  it('ist zugeklappt: nur der Name der gewählten Optik und „Ändern", keine Kacheln', () => {
    mount(createElement(TableLookPicker, { value: 'ledger', options, onChange: vi.fn() }));
    expect(container!.querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(container!.querySelector('table')).toBeNull();
    expect(container!.querySelector('[data-look-current]')?.textContent).toBe('ledger');
  });

  it('zeigt aufgeklappt zehn Kacheln mit Vorschau und meldet die Wahl — Standard als „nicht gesetzt"', () => {
    const onChange = vi.fn();
    mount(createElement(TableLookPicker, { value: undefined, options, onChange }));
    aufklappen();
    const kacheln = container!.querySelectorAll('[role="radio"]');
    expect(kacheln).toHaveLength(10);
    expect(container!.querySelector('[data-look="standard"]')?.getAttribute('aria-checked')).toBe(
      'true'
    );
    // Every tile carries a real table in its look.
    expect(container!.querySelector('[data-look="ledger"] table')).not.toBeNull();

    act(() => (container!.querySelector('[data-look="accent"]') as HTMLButtonElement).click());
    expect(onChange).toHaveBeenLastCalledWith('accent');
    // A choice collapses the tiles again.
    expect(container!.querySelectorAll('[role="radio"]')).toHaveLength(0);

    aufklappen();
    act(() => (container!.querySelector('[data-look="standard"]') as HTMLButtonElement).click());
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });
});
