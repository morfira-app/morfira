// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  cellMark,
  clearMarks,
  initialValues,
  marksFromServer,
  validateTask,
  valuesToSend,
  type TaskFieldView,
} from '../features/elements/workflow-interaction/task-form.js';

const fields: TaskFieldView[] = [
  { key: 'kunde', mode: 'show', value: 'Meier' },
  { key: 'rabatt', mode: 'fill', type: 'number', required: true, max: 15, value: null },
  { key: 'beleg', mode: 'fill', type: 'file', required: true, value: null },
  {
    key: 'pos',
    mode: 'edit',
    type: 'rows',
    value: [{ __row: 0, artikel: 'Ziegel' }],
    resolvedColumns: [
      {
        key: 'artikel',
        label: 'Artikel',
        editable: false,
        additional: false,
        inputType: 'text',
        required: false,
      },
      {
        key: 'menge',
        label: 'Menge',
        editable: true,
        additional: true,
        inputType: 'number',
        required: true,
      },
    ],
  },
];

describe('task-form (Workflow-Aufgaben, ADR 0415)', () => {
  it('Ausgangswerte nur für änderbare Felder', () => {
    expect(initialValues(fields)).toEqual({
      rabatt: null,
      beleg: null,
      pos: [{ __row: 0, artikel: 'Ziegel' }],
    });
  });

  it('prüft Pflicht, Grenzen, Datei und Rasterzellen vor dem Absenden', () => {
    const marks = validateTask(fields, { rabatt: 20, beleg: null, pos: [{ __row: 0 }] });
    expect([...marks].sort()).toEqual(['beleg', cellMark('pos', 0, 'menge'), 'rabatt'].sort());
  });

  it('Felder aus anderen Elementen prüft erst der Server', () => {
    const marks = validateTask(fields, { rabatt: null, beleg: null, pos: [] }, new Set(['rabatt']));
    expect(marks.has('rabatt')).toBe(false);
  });

  it('wandelt Zahlen um und lässt sehen-Felder weg', () => {
    expect(valuesToSend(fields, { kunde: 'x', rabatt: '5', beleg: null })).toEqual({
      rabatt: 5,
      beleg: null,
    });
  });

  it('macht aus Befunden des Servers Markierungen — Feld und Rasterzelle', () => {
    const marks = marksFromServer({
      issues: [
        { code: 'field', key: 'rabatt', error: 'max' },
        {
          code: 'rows',
          key: 'pos',
          issue: { code: 'cell', row: 1, key: 'menge', error: 'required' },
        },
        { code: 'rows', key: 'pos', issue: { code: 'add_not_allowed', row: 2 } },
      ],
    });
    expect([...marks]).toEqual(['rabatt', cellMark('pos', 1, 'menge')]);
  });

  it('ein geändertes Feld verliert seine Markierung, Rasterzellen behalten ihre', () => {
    const marks = new Set(['rabatt', 'beleg', cellMark('pos', 0, 'menge')]);
    expect([...clearMarks(marks, 'rabatt')].sort()).toEqual(['beleg', cellMark('pos', 0, 'menge')]);
    expect(clearMarks(marks, 'pos')).toBe(marks);
  });

  it('Zurückgeben markiert keine leeren Pflichtfelder, zu hohe Werte schon (EA4)', () => {
    const leer = { rabatt: null, beleg: null, pos: [{ __row: 0, artikel: 'Ziegel', menge: '' }] };
    expect(validateTask(fields, leer, new Set(), 'released').size).toBeGreaterThan(0);
    expect([...validateTask(fields, leer, new Set(), 'rejected')]).toEqual([]);
    expect([...validateTask(fields, { ...leer, rabatt: 20 }, new Set(), 'rejected')]).toEqual([
      'rabatt',
    ]);
  });
});
