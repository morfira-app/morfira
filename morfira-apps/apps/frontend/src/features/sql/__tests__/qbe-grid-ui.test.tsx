import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import { buildSql } from '../build-sql.js';
import { builderDialect } from '../dialect.js';

/**
 * GUARD of the grid operation (ADR 0208): cells commit as in Access only on leaving —
 * otherwise every keystroke would rewrite the model, and `> ` would become `= '>'` before the
 * number is there.
 * And the grid writes what it shows: show checkbox and criterion end up in the SQL.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { default: QbeGrid } = await import('../QbeGrid.js');

const BASE: SqlQueryModel = {
  from: { table: 'kunden', alias: 'k' },
  joins: [],
  columns: [{ expr: 'k.name' }, { expr: 'k.ort' }],
  filters: [],
  groupBy: [],
  orderBy: [],
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount() {
  const changes: SqlQueryModel[] = [];
  function Harness() {
    const [model, setModel] = useState(BASE);
    return createElement(QbeGrid, {
      model,
      onChange: (m: SqlQueryModel) => {
        changes.push(m);
        setModel(m);
      },
      tableRefs: ['k'],
      columnsListId: 'cols',
      supportsIlike: true,
    });
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
  const input = (label: string) =>
    host!.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
  const type = (el: HTMLInputElement, text: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      el.focus();
      el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    });
    act(() => {
      setter.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const sql = () => buildSql(changes.at(-1) ?? BASE, builderDialect('postgres'));
  return { changes, input, type, sql };
}

describe('QBE-Raster: bedienen', () => {
  it('übernimmt ein Kriterium erst beim Verlassen der Zelle', () => {
    const g = mount();
    const cell = g.input('sql.qbe.criteria 2');
    g.type(cell, '> ');
    expect(g.changes).toHaveLength(0); // half typed: nothing written yet
    g.type(cell, "= 'Trier'");
    act(() => cell.blur());
    expect(g.sql()).toBe('SELECT k.name, k.ort\nFROM "kunden" "k"\nWHERE k.ort = \'Trier\'');
  });

  it('Anzeigen aus: Spalte fällt aus dem SELECT, bleibt im Raster stehen', () => {
    const g = mount();
    act(() => g.input('sql.qbe.show 1').click());
    expect(g.sql()).toBe('SELECT k.ort\nFROM "kunden" "k"');
    // The hidden column without effect stays there and can be switched on again.
    // (It moves to the end: the model knows no columns without effect, the grid keeps them locally.)
    expect(g.input('sql.qbe.field 2').value).toBe('k.name');
    expect(g.input('sql.qbe.show 2').checked).toBe(false);
    act(() => g.input('sql.qbe.show 2').click());
    expect(g.sql()).toBe('SELECT k.ort, k.name\nFROM "kunden" "k"');
  });

  it('berechnetes Feld in Access-Schreibweise: Name: Ausdruck', () => {
    const g = mount();
    const field = g.input('sql.qbe.field 2');
    g.type(field, 'Wohnort: UPPER(k.ort)');
    act(() => field.blur());
    expect(g.sql()).toBe('SELECT k.name, UPPER(k.ort) AS Wohnort\nFROM "kunden" "k"');
  });
});
