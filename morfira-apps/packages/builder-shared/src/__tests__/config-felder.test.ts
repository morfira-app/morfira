import { describe, it, expect } from 'vitest';
import { unbekannteConfigFelder } from '../config-felder.js';

/**
 * ADR 0389 — unknown fields of an element config are reported instead of being saved silently. The
 * cases are verbatim from the demo runs: a button size that does not exist (Dorfladen, L7), and
 * formatter parameters that `money` does not know (Architekturbüro, A4).
 */
const TABELLE = ['columns', 'title', 'options.rowActions', 'options.pageSize', 'options.editing'];

describe('unbekannteConfigFelder', () => {
  it('findet die Knopfgröße einer Zeilen-Aktion', () => {
    const h = unbekannteConfigFelder(
      'table',
      {
        options: {
          rowActions: [{ type: 'run_action', label: 'Abgeholt', actionId: 7, size: 'xl' }],
        },
      },
      TABELLE
    );
    expect(h.map((x) => x.pfad)).toEqual(['options.rowActions[0].size']);
  });

  it('findet erfundene Formatter-Parameter und Formatter-Arten', () => {
    const h = unbekannteConfigFelder(
      'table',
      {
        columns: [
          {
            field: 'stunden',
            title: 'Stunden',
            formatter: { type: 'money', params: { symbol: ' h', symbolAfter: true, precision: 2 } },
          },
          { field: 'x', title: 'X', formatter: { type: 'decimal' } },
        ],
      },
      TABELLE
    );
    expect(h.map((x) => x.pfad)).toEqual([
      'columns[0].formatter.params.symbol',
      'columns[0].formatter.params.symbolAfter',
      'columns[1].formatter.type',
    ]);
  });

  it('meldet unbekannte Felder erster Ebene und unter options — Rahmenfelder nicht', () => {
    const h = unbekannteConfigFelder(
      'table',
      {
        title: 'T',
        visibility: [],
        refreshIntervalSec: 30,
        density: 'touch',
        options: { pageSize: 10, look2: 'x' },
      },
      TABELLE
    );
    expect(h.map((x) => x.pfad)).toEqual(['density', 'options.look2']);
  });

  it('schweigt bei einer richtigen Tabelle', () => {
    const h = unbekannteConfigFelder(
      'table',
      {
        title: 'Mängel',
        columns: [
          {
            field: 'frist',
            title: 'Frist',
            formatter: { type: 'datetime', params: { dateStyle: 'medium' } },
          },
        ],
        options: {
          pageSize: 15,
          rowActions: [{ type: 'run_action', actionId: 7, reloadRefs: ['liste'] }],
        },
      },
      TABELLE
    );
    expect(h).toEqual([]);
  });

  it('prüft Spalten anderer Typen nicht — die Detailkarte nennt sie anders (ADR 0126)', () => {
    expect(
      unbekannteConfigFelder('detail-card', { columns: [{ column: 'nr', label: 'Nr.' }] }, [
        'columns',
      ])
    ).toEqual([]);
  });

  it('ohne Schema keine Prüfung der ersten Ebene (Runtime-Typen)', () => {
    expect(unbekannteConfigFelder('mein-typ', { irgendwas: 1 }, [])).toEqual([]);
  });
});
