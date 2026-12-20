import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ElementValue } from '@morfira/types';
import { shouldPublishRows, rowsValue } from '../features/page-viewer/publish-rows.js';

/**
 * ADR 0117 — every element with a data source publishes its rows.
 *
 * Before, only the table did that. Whoever put an `api` source into a detail card could not get at the
 * result: A text element next to it resolved `${page.elements.filmsuche.rows.0.…}` into
 * nothing, because nothing was there.
 */
const mitQuelle = { ref_name: 'filmsuche', data_source: { type: 'api' } } as never;

describe('shouldPublishRows — wann der Rahmen einspringt', () => {
  it('für ein Element mit Datenquelle und Namen', () => {
    expect(shouldPublishRows(mitQuelle, undefined)).toBe(true);
  });

  it('nicht ohne Namen — es gäbe keinen Token, unter dem es zu finden wäre', () => {
    expect(
      shouldPublishRows({ ref_name: null, data_source: { type: 'api' } } as never, undefined)
    ).toBe(false);
  });

  it('nicht ohne Datenquelle — sonst stünde für jeden Textblock ein leerer Eintrag im Kontext', () => {
    expect(shouldPublishRows({ ref_name: 'text1', data_source: null } as never, undefined)).toBe(
      false
    );
  });

  it('verdrängt nicht, was ein Element selbst registriert hat', () => {
    // For the table, `value` means the **selected** row — something other than “the first”.
    const tabelle = { value: { id: 7 }, _type: 'table', rows: [] } as ElementValue;
    expect(shouldPublishRows(mitQuelle, tabelle)).toBe(false);
    const eingabe = { value: 'Matrix', _type: 'text' } as ElementValue;
    expect(shouldPublishRows(mitQuelle, eingabe)).toBe(false);
  });

  it('erneuert aber den eigenen Eintrag', () => {
    const eigener = { value: null, _type: 'data', rows: [] } as ElementValue;
    expect(shouldPublishRows(mitQuelle, eigener)).toBe(true);
  });
});

describe('rowsValue — was im Kontext steht', () => {
  it('alle Zeilen, und `value` als Abkürzung auf die erste', () => {
    const rows = [{ title: 'Matrix' }, { title: 'Tron' }];
    expect(rowsValue(rows)).toEqual({ value: { title: 'Matrix' }, _type: 'data', rows });
  });

  it('ohne Zeilen ist `value` null — nicht undefined', () => {
    // `undefined` would leave the token unresolved and thus look like a typo.
    expect(rowsValue([])).toEqual({ value: null, _type: 'data', rows: [] });
  });
});

/**
 * The frame registers in an effect that hangs on the rows **reference**. A `?? []` at the
 * point of use created a new array on every render — registering notifies, that
 * re-renders, that registers again. This loop is the reason for the one shared
 * empty constant; it must not be removed by accident.
 */
describe('Endlos-Schleife der Zeilen-Veröffentlichung', () => {
  const HIER = dirname(fileURLToPath(import.meta.url));
  const quelle = readFileSync(join(HIER, '../features/page-viewer/PageRenderer.tsx'), 'utf-8');

  it('der Renderer reicht eine stabile Leer-Referenz durch', () => {
    expect(quelle).toContain('const KEINE_ZEILEN: unknown[] = []');
    expect(quelle).toMatch(/page\.initialData\[element\.id\] \?\? KEINE_ZEILEN/);
  });

  it('kein frisches Array an der Verwendungsstelle', () => {
    expect(quelle).not.toMatch(/page\.initialData\[element\.id\] \?\? \[\]/);
  });
});
