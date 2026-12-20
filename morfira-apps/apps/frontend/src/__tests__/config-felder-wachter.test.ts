// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TABELLEN_AKTION_FELDER, TABELLEN_SPALTEN_FELDER } from '@morfira/builder-shared';

/**
 * ADR 0389 — the field lists against which the assistant has its table configs checked are those
 * of the real types. If `ColumnDef` or a table action gets a new field without the list
 * following, the assistant would report a valid field as “wirkungslos” (ineffective) — this test prevents that.
 */
const felder = (datei: string, iface: string): string[] => {
  const src = readFileSync(resolve(process.cwd(), datei), 'utf8');
  const start = src.search(new RegExp(`interface ${iface}\\b[^{]*\\{`));
  expect(start, `${iface} in ${datei}`).toBeGreaterThan(-1);
  const rumpf = src.slice(src.indexOf('{', start) + 1, src.indexOf('\n}', start));
  return [...rumpf.matchAll(/^ {2}([a-zA-Z]+)\??:/gm)].map((m) => m[1]!);
};

describe('Feldlisten der Config-Prüfung (ADR 0389)', () => {
  it('kennt jedes Feld einer Tabellen-Spalte', () => {
    const echt = felder('src/features/elements/table/TableElement.tsx', 'ColumnDef');
    expect(echt).toContain('formatter'); // otherwise the guard would check nothing
    expect(echt.filter((f) => !TABELLEN_SPALTEN_FELDER.includes(f))).toEqual([]);
  });

  it('kennt jedes Feld einer Tabellen-Aktion', () => {
    const echt = [
      ...felder('src/features/elements/element-action.ts', 'ElementActionDef'),
      ...felder('src/features/elements/table/table-actions.ts', 'TableActionDef'),
    ];
    expect(echt).toEqual(expect.arrayContaining(['actionId', 'reloadRefs', 'label', 'visibleIf']));
    expect(echt.filter((f) => !TABELLEN_AKTION_FELDER.includes(f))).toEqual([]);
  });
});
