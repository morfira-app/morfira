import { describe, it, expect } from 'vitest';
import { collectPageProblems } from '../builder-problems.js';
import {
  collectRowFormatProblems,
  ROW_FORMAT_OPS,
  ROW_FORMAT_STYLE_NAMES,
} from '../zeilen-format.js';

/**
 * ADR 0635: a row-format rule outside the renderer's vocabulary colours nothing — and says nothing.
 * Found in two demo apps (`op: "eq"`, `style: "rot"`); now a warning in the problems panel and in
 * `check_app`.
 */
const tabelle = (rowFormat: unknown) => ({
  id: 7,
  type: 'table',
  ref_name: 'liste',
  config: { options: { rowFormat } },
});

describe('Zeilenformat-Vokabular', () => {
  it('gültige Regeln: kein Befund', () => {
    expect(
      collectRowFormatProblems([
        tabelle([
          { op: '==', field: 'status', value: 'offen', style: 'red' },
          { op: 'not_empty', field: 'bemerkung' },
          { op: 'in', field: 'art', value: 'a,b', style: 'muted' },
        ]),
      ])
    ).toEqual([]);
  });

  it('unbekannter Vergleich und unbekannte Darstellung werden je Regel gemeldet', () => {
    const befunde = collectRowFormatProblems([
      tabelle([{ op: 'eq', field: 'ueberfaellig', value: 'ja', style: 'rot' }]),
    ]);
    expect(befunde).toEqual([
      expect.objectContaining({
        id: 'row-format-op-7-0',
        severity: 'warning',
        messageKey: 'problems.rowFormatOp',
        messageParams: expect.objectContaining({ ref: 'liste', op: 'eq' }),
        targetId: 7,
      }),
      expect.objectContaining({
        id: 'row-format-style-7-0',
        messageKey: 'problems.rowFormatStyle',
        messageParams: expect.objectContaining({ ref: 'liste', style: 'rot' }),
      }),
    ]);
  });

  it('andere Elemente und Tabellen ohne Zeilenformat bleiben still', () => {
    expect(
      collectRowFormatProblems([
        { id: 1, type: 'kpi', ref_name: 'k', config: { options: { rowFormat: [{ op: 'eq' }] } } },
        { id: 2, type: 'table', ref_name: 't', config: {} },
      ])
    ).toEqual([]);
  });

  it('läuft im Seiten-Linter mit — dem Problem-Panel und check_app', () => {
    const befunde = collectPageProblems([tabelle([{ op: 'gt', field: 'x', value: 1 }])]);
    expect(befunde.map((b) => b.messageKey)).toContain('problems.rowFormatOp');
  });

  it('das Vokabular ist das des Renderers', () => {
    expect(ROW_FORMAT_OPS).toContain('==');
    expect(ROW_FORMAT_STYLE_NAMES).toEqual([
      'red',
      'green',
      'yellow',
      'blue',
      'gray',
      'bold',
      'strike',
      'muted',
    ]);
  });
});
