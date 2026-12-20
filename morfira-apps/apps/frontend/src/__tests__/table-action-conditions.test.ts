// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  actionIconFor,
  rulesPass,
  rulesPassAll,
  type TableActionDef,
} from '../features/elements/table/table-actions.js';

/**
 * The promise of S7: A button that does nothing on this row is not shown there —
 * or is shown visibly locked. Before, the only feedback was the error message after the click.
 *
 * The grammar is deliberately that of conditional formatting (`RowFormatRule`); what is checked here
 * is therefore not the operator evaluation (`row-format` does that), but the combination: AND across
 * all rules, empty list ⇒ met, missing row ⇒ met, half-filled editor entries ⇒ ignored.
 */

const offen = { status: 'offen', betrag: 100 };
const erledigt = { status: 'erledigt', betrag: 0 };

describe('rulesPass', () => {
  it('lässt ohne Regeln alles durch', () => {
    expect(rulesPass(undefined, offen)).toBe(true);
    expect(rulesPass([], offen)).toBe(true);
  });

  it('verknüpft mehrere Regeln mit UND', () => {
    const rules = [
      { field: 'status', op: '==' as const, value: 'offen' },
      { field: 'betrag', op: '>' as const, value: 50 },
    ];
    expect(rulesPass(rules, offen)).toBe(true);
    expect(rulesPass(rules, { status: 'offen', betrag: 10 })).toBe(false);
    expect(rulesPass(rules, erledigt)).toBe(false);
  });

  it('überspringt Regeln ohne Feld, statt still zu sperren', () => {
    expect(rulesPass([{ field: '', op: '==', value: 'x' }], offen)).toBe(true);
  });

  it('gilt ohne Zeile als erfüllt', () => {
    expect(rulesPass([{ field: 'status', op: '==', value: 'offen' }], undefined)).toBe(true);
  });
});

describe('rulesPassAll', () => {
  const rules = [{ field: 'status', op: '==' as const, value: 'offen' }];

  it('verlangt die Bedingung von jeder markierten Zeile', () => {
    expect(rulesPassAll(rules, [offen, { status: 'offen' }])).toBe(true);
    expect(rulesPassAll(rules, [offen, erledigt])).toBe(false);
  });

  it('gilt ohne Auswahl als erfüllt — sonst verschwände der Knopf vor dem ersten Klick', () => {
    expect(rulesPassAll(rules, [])).toBe(true);
  });
});

describe('actionIconFor', () => {
  const action: TableActionDef = {
    type: 'run_action',
    icon: 'boxicons:bx-circle',
    iconMap: { field: 'status', map: { offen: 'boxicons:bx-time', erledigt: 'boxicons:bx-check' } },
  };

  it('nimmt das Symbol des Zeilenwerts', () => {
    expect(actionIconFor(action, offen)).toBe('boxicons:bx-time');
    expect(actionIconFor(action, erledigt)).toBe('boxicons:bx-check');
  });

  it('fällt ohne Treffer auf das feste Symbol zurück', () => {
    expect(actionIconFor(action, { status: 'unbekannt' })).toBe('boxicons:bx-circle');
    expect(actionIconFor(action, undefined)).toBe('boxicons:bx-circle');
    expect(actionIconFor({ type: 'run_action', icon: 'a:b' }, offen)).toBe('a:b');
  });
});
