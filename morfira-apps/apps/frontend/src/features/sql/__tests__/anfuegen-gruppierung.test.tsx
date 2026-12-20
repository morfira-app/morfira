import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import pgBuild from 'node-sql-parser/build/postgresql';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import { buildSql } from '../build-sql.js';
import { builderDialect } from '../dialect.js';
import { gridToModel, modelToGrid, setTotals } from '../qbe-grid.js';
import { sqlToModel, type SqlAstParser } from '../sql-parse-model.js';

/**
 * GUARD: append query with grouping (`INSERT … SELECT … GROUP BY`, ADR 0220). The model always
 * carried the grouping — but the switch “Funktionen” (Functions) stood only for the selection. In
 * the draft of an append query the totals row could therefore be neither switched on nor off
 * again: once off (or after the type switch without a group), it stayed off.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { default: QbeGrid } = await import('../QbeGrid.js');

const pg = builderDialect('postgres');
const parser = new pgBuild.Parser() as unknown as SqlAstParser;
const read = (sql: string): SqlQueryModel => {
  const r = sqlToModel(sql, 'postgres', parser, undefined, { actions: true });
  if (r.kind !== 'model') throw new Error(r.obstacles.join(','));
  return r.model;
};

const GROUPED = 'INSERT INTO t (a,b) SELECT x, sum(y) FROM s GROUP BY x';
const GROUPED_SQL = 'INSERT INTO "t" (a, b)\nSELECT x, SUM(y)\nFROM "s"\nGROUP BY x';

describe('Anfügeabfrage mit Gruppierung — Modell', () => {
  it('Text → Modell → Text verlustfrei', () => {
    const m = read(GROUPED);
    expect(m.groupBy).toEqual(['x']);
    expect(m.columns).toEqual([{ expr: 'x' }, { expr: 'y', aggregate: 'sum' }]);
    expect(buildSql(m, pg)).toBe(GROUPED_SQL);
    expect(read(buildSql(m, pg))).toEqual(m);
  });

  it('übersteht die Projektion ins Raster und zurück', () => {
    const m = read(GROUPED);
    const grid = modelToGrid(m);
    expect(grid.totals).toBe(true);
    expect(grid.columns.map((c) => [c.field, c.func, c.appendTo])).toEqual([
      ['x', 'group', 'a'],
      ['y', 'sum', 'b'],
    ]);
    expect(buildSql(gridToModel(grid, m), pg)).toBe(GROUPED_SQL);
  });

  it('Funktionen aus und wieder an: die Gruppierung kommt zurück', () => {
    const m = read(GROUPED);
    const off = gridToModel(setTotals(modelToGrid(m), false), m);
    expect(buildSql(off, pg)).toBe('INSERT INTO "t" (a, b)\nSELECT x, y\nFROM "s"');
    const on = gridToModel(setTotals(modelToGrid(off), true), off);
    expect(buildSql(on, pg)).toBe('INSERT INTO "t" (a, b)\nSELECT x, y\nFROM "s"\nGROUP BY x, y');
  });
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(initial: SqlQueryModel) {
  const changes: SqlQueryModel[] = [];
  function Harness() {
    const [model, setModel] = useState(initial);
    return createElement(QbeGrid, {
      model,
      onChange: (m: SqlQueryModel) => {
        changes.push(m);
        setModel(m);
      },
      tableRefs: ['s'],
      columnsListId: 'cols',
      supportsIlike: true,
      targetColumns: ['a', 'b'],
    });
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
  /** The switch “Funktionen” (Functions) — a checkbox in a label with this text. */
  const totals = () =>
    [...host!.querySelectorAll('label')]
      .find((l) => l.textContent?.includes('sql.qbe.totals'))
      ?.querySelector('input[type="checkbox"]') as HTMLInputElement | null | undefined;
  const select = (label: string) =>
    host!.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
  const pick = (el: HTMLSelectElement, value: string) =>
    act(() => {
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const sql = () => buildSql(changes.at(-1) ?? initial, pg);
  return { totals, select, pick, sql };
}

describe('Anfügeabfrage mit Gruppierung — Entwurf', () => {
  it('zeigt den Schalter „Funktionen" und schaltet die Gruppierung aus und wieder ein', () => {
    const g = mount(read(GROUPED));
    const box = g.totals();
    expect(box, 'Schalter „Funktionen" fehlt bei der Anfügeabfrage').toBeTruthy();
    expect(box!.checked).toBe(true);

    act(() => box!.click());
    expect(g.sql()).toBe('INSERT INTO "t" (a, b)\nSELECT x, y\nFROM "s"');
    expect(g.totals()!.checked).toBe(false);

    act(() => g.totals()!.click());
    expect(g.totals()!.checked).toBe(true);
    g.pick(g.select('sql.qbe.funcRow 2'), 'sum');
    expect(g.sql()).toBe(GROUPED_SQL);
  });

  it('schaltet die Gruppierung bei einer Anfügeabfrage ohne Gruppe ein', () => {
    const g = mount(read('INSERT INTO t (a, b) SELECT x, y FROM s'));
    expect(g.totals()!.checked).toBe(false);
    act(() => g.totals()!.click());
    g.pick(g.select('sql.qbe.funcRow 2'), 'sum');
    expect(g.sql()).toBe(GROUPED_SQL);
  });

  it('VALUES hat keine Auswahl — dort bleibt der Schalter weg', () => {
    const g = mount(read('INSERT INTO t (a, b) VALUES (1, 2)'));
    expect(g.totals()).toBeFalsy();
  });
});
