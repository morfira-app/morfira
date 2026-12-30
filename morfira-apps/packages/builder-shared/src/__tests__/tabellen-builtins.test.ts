import { describe, it, expect } from 'vitest';
import {
  TABELLEN_BUILTINS,
  pruefeTabellenAktionen,
  tabellenBuiltinsFuer,
} from '../tabellen-builtins.js';

describe('tabellenBuiltinsFuer', () => {
  it('nennt je Stelle die dort angebotenen Standard-Aktionen', () => {
    expect(tabellenBuiltinsFuer('row')).toEqual(['record_delete', 'record_duplicate']);
    expect(tabellenBuiltinsFuer('header')).toEqual(['record_delete_selected']);
    expect(tabellenBuiltinsFuer('cell-save')).toEqual(['record_save_cell']);
    expect(tabellenBuiltinsFuer('add-row')).toEqual(['record_create']);
    expect(tabellenBuiltinsFuer('row-reorder')).toEqual(['record_reorder']);
  });

  it('kennt jede Standard-Aktion an mindestens einer Stelle', () => {
    for (const slots of Object.values(TABELLEN_BUILTINS)) expect(slots.length).toBeGreaterThan(0);
  });
});

describe('pruefeTabellenAktionen (BA19)', () => {
  it('lässt gültige Einträge und fremde Felder durch und sammelt die actionIds', () => {
    const { probleme, actionIds } = pruefeTabellenAktionen({
      rowActions: [
        { type: 'run_action', builtin: 'record_delete', iconOnly: true },
        { type: 'run_action', actionId: 12, params: { id: '${row.id}' } },
        { type: 'navigate', url: '/x' },
        { type: 'run_action', actionId: 12 },
      ],
      headerActions: [{ type: 'run_action', builtin: 'record_delete_selected', bulk: true }],
    });
    expect(probleme).toEqual([]);
    expect(actionIds).toEqual([12]);
  });

  it('meldet unbekannte Schlüssel, falsche Stellen und ungültige actionIds', () => {
    const { probleme } = pruefeTabellenAktionen({
      rowActions: [{ builtin: 'record_delete_selected' }, { actionId: '7' }],
      headerActions: [{ builtin: 'record_delete_bulk' }],
    });
    expect(probleme).toEqual([
      {
        art: 'builtin_falscher_platz',
        liste: 'rowActions',
        index: 0,
        builtin: 'record_delete_selected',
        erlaubt: ['record_delete', 'record_duplicate'],
      },
      { art: 'action_id_ungueltig', liste: 'rowActions', index: 1, actionId: '7' },
      {
        art: 'builtin_unbekannt',
        liste: 'headerActions',
        index: 0,
        builtin: 'record_delete_bulk',
        erlaubt: ['record_delete_selected'],
      },
    ]);
  });

  it('ein builtin schlägt eine gleichzeitig gesetzte actionId — die wird nicht geprüft', () => {
    expect(
      pruefeTabellenAktionen({ rowActions: [{ builtin: 'record_delete', actionId: 'alt' }] })
    ).toEqual({ probleme: [], actionIds: [] });
  });

  it('übersieht, was keine Aktionsliste ist', () => {
    expect(pruefeTabellenAktionen(undefined)).toEqual({ probleme: [], actionIds: [] });
    expect(pruefeTabellenAktionen({ rowActions: null, headerActions: 'x' })).toEqual({
      probleme: [],
      actionIds: [],
    });
  });
});
