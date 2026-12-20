// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  actionPresentation,
  type TableActionDef,
} from '../features/elements/table/table-actions.js';
import { actionsColumnWidth } from '../features/elements/table/column-layout.js';

/**
 * Table actions as a pure icon with a hint on hover (ADR 0266). It was not possible live:
 * “Datensatz löschen” (delete record) with a minus symbol got its label “Löschen” prefilled
 * and showed it next to the icon — there was no way to leave it out.
 */
const loeschen: TableActionDef = {
  type: 'run_action',
  builtin: 'record_delete',
  label: 'Löschen', // prefilled this way by `withBuiltinDefaults`
  icon: 'boxicons:bx-minus-circle',
};

describe('actionPresentation', () => {
  it('zeigt ohne Einstellung Icon und Bezeichnung — wie bisher', () => {
    expect(actionPresentation(loeschen)).toEqual({
      icon: 'boxicons:bx-minus-circle',
      text: 'Löschen',
      tooltip: 'Löschen',
      ariaLabel: 'Löschen',
    });
  });

  it('„Nur Icon": kein sichtbarer Text, die Bezeichnung bleibt Hinweis und Vorlese-Name', () => {
    const shown = actionPresentation({ ...loeschen, iconOnly: true });
    expect(shown.text).toBeUndefined();
    expect(shown.icon).toBe('boxicons:bx-minus-circle');
    expect(shown.tooltip).toBe('Löschen');
    expect(shown.ariaLabel).toBe('Löschen');
  });

  it('der Hinweis ersetzt beim Überfahren die Bezeichnung und löst ${row.*} auf', () => {
    const shown = actionPresentation(
      { ...loeschen, iconOnly: true, hint: 'Löschen von ${row.titel}?' },
      { titel: 'Monster Uni' }
    );
    expect(shown.tooltip).toBe('Löschen von Monster Uni?');
    expect(shown.ariaLabel).toBe('Löschen');
  });

  it('ohne Bezeichnung wird der Hinweis zum Vorlese-Namen', () => {
    const shown = actionPresentation({ type: 'navigate', icon: 'x:y', hint: 'Öffnen' });
    expect(shown).toEqual({ icon: 'x:y', tooltip: 'Öffnen', ariaLabel: 'Öffnen' });
  });

  it('„Nur Icon" ohne Icon zeigt die Bezeichnung trotzdem — ein leerer Knopf wäre keiner', () => {
    expect(actionPresentation({ type: 'navigate', label: 'Details', iconOnly: true }).text).toBe(
      'Details'
    );
  });

  it('„Nur Icon" gilt auch für ein Symbol je Zeilenwert', () => {
    const shown = actionPresentation(
      {
        type: 'run_action',
        label: 'Status',
        iconOnly: true,
        iconMap: { field: 'status', map: { offen: 'x:offen' } },
      },
      { status: 'offen' }
    );
    expect(shown).toMatchObject({ icon: 'x:offen', tooltip: 'Status' });
    expect(shown.text).toBeUndefined();
  });
});

describe('Breite der Aktionsspalte', () => {
  it('ein reiner Icon-Knopf braucht weniger Platz als einer mit Bezeichnung', () => {
    const mitText = actionsColumnWidth([[{ label: 'Löschen', icon: true }, { label: 'Details' }]]);
    const nurIcon = actionsColumnWidth([[{ icon: true }, { label: 'Details' }]]);
    expect(nurIcon).toBeLessThan(mitText);
  });
});
