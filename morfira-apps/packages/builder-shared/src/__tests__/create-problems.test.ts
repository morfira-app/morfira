import { describe, it, expect } from 'vitest';
import { collectPageProblems, type PageProblemElement } from '../builder-problems.js';
import { collectCreateProblems, collectionModels } from '../create-problems.js';

/**
 * Ways to create or change a record that can never work (ADR 0641) — what `check_app`, the
 * self-repair and the “Problems” panel say about them. The counterpart is as important: what the
 * running page repairs itself must not be reported, otherwise the assistant repairs what is intact.
 */

const models = collectionModels([
  {
    collection: 'rechnungen',
    key_field: 'nummer',
    fields: [
      { name: 'nummer', type: 'text', required: true },
      {
        name: 'kunde',
        type: 'reference',
        required: true,
        reference: { collection: 'kunden', display: 'name' },
      },
      { name: 'betrag', type: 'number' },
    ],
  },
  { collection: 'frei', fields: [] },
]);

const element = (
  type: string,
  config: unknown,
  dataSource: unknown = type === 'table' ? { type: 'record', collection: 'rechnungen' } : undefined
): PageProblemElement => ({ id: 1, type, ref_name: 'liste', config, dataSource });

const tabelle = (editing: unknown, columns: unknown[], dataSource?: unknown) =>
  element(
    'table',
    { columns, options: { editing } },
    ...(dataSource === undefined ? [] : [dataSource])
  );
const keys = (...els: PageProblemElement[]) =>
  collectCreateProblems(els, models).map((p) => p.messageKey);

const betrag = { field: 'betrag', edit: { editable: true, inputType: 'number' } };
const anlegen = { addRow: { builtin: 'record_create' } };

describe('Tabelle: „Neue Zeile“, die nie erscheint', () => {
  it('meldet ein fehlendes Ziel, eine fehlende Tabelle, eine fehlende Adresse und fehlende Felder', () => {
    expect(keys(tabelle({ addRow: {} }, [betrag]))).toEqual(['problems.addRowNoTarget']);
    expect(keys(tabelle(anlegen, [betrag], { type: 'sql', query: 'SELECT 1' }))).toEqual([
      'problems.addRowNoCollection',
    ]);
    expect(keys(tabelle({ addRow: { mode: 'page' } }, [betrag]))).toEqual(['problems.addRowNoUrl']);
    expect(keys(tabelle(anlegen, [{ field: 'betrag' }]))).toEqual(['problems.addRowNoFields']);
  });

  it('schweigt über das fehlende Pflichtfeld — danach fragt das Fenster selbst', () => {
    expect(keys(tabelle(anlegen, [betrag]))).toEqual([]);
  });

  it('schweigt bei einer eigenen Aktion und bei einer eigenen Seite mit Adresse', () => {
    expect(keys(tabelle({ addRow: { actionId: 3 } }, [betrag]))).toEqual([]);
    expect(keys(tabelle({ addRow: { mode: 'page', url: '/x' } }, []))).toEqual([]);
  });
});

describe('Tabelle: Spalte, die ein unbekanntes Feld schreibt', () => {
  const alsText = { field: 'kunde_label', title: 'Kunde', edit: { editable: true } };

  it('meldet die Beschriftung eines Verweises als Textfeld — der Server lehnt sie immer ab', () => {
    const befunde = collectCreateProblems([tabelle(anlegen, [betrag, alsText])], models);
    expect(befunde).toMatchObject([
      {
        severity: 'error',
        messageKey: 'problems.editFieldUnknown',
        messageParams: { column: 'Kunde', field: 'kunde_label', collection: 'rechnungen' },
        targetId: 1,
      },
    ]);
  });

  it('kennt die Verweis-Spalte und den umgekehrten Weg über die Schlüsselspalte', () => {
    expect(
      keys(
        tabelle({ ...anlegen, saveBuiltin: 'record_save_cell' }, [
          { field: 'kunde_label', edit: { editable: true, inputType: 'reference' } },
          { field: 'kunde', edit: { editable: true, inputType: 'select' } },
        ])
      )
    ).toEqual([]);
  });

  it('prüft jeden Weg nur an den Spalten, die er benutzt', () => {
    const nurAendern = { ...alsText, edit: { editable: true, scope: 'update' } };
    // Creating does not use the column — and without cell saving nobody else does.
    expect(keys(tabelle(anlegen, [betrag, nurAendern]))).toEqual([]);
    expect(keys(tabelle({ saveBuiltin: 'record_save_cell' }, [nurAendern]))).toEqual([
      'problems.editFieldUnknown',
    ]);
  });

  it('schweigt ohne Datenmodell und bei eigenen Aktionen — dort entscheidet niemand vorab', () => {
    expect(keys(tabelle(anlegen, [alsText], { type: 'record', collection: 'frei' }))).toEqual([]);
    expect(keys(tabelle(anlegen, [alsText], { type: 'record', collection: 'fremd.t' }))).toEqual(
      []
    );
    expect(keys(tabelle({ saveActionId: 4 }, [alsText]))).toEqual([]);
  });

  it('prüft bei einer SQL-Quelle gegen die Zieltabelle', () => {
    const sql = { type: 'sql', query: 'SELECT 1' };
    expect(
      keys(tabelle({ ...anlegen, targetCollection: 'rechnungen' }, [betrag, alsText], sql))
    ).toEqual(['problems.editFieldUnknown']);
  });
});

describe('Formular mit eigener Feldliste', () => {
  const formular = (config: Record<string, unknown>) =>
    element('record-form', { collection: 'rechnungen', ...config });

  it('schweigt bei bloßen Namen und bei einem fehlenden Pflichtfeld — das ergänzt das Formular', () => {
    expect(keys(formular({ fields: ['betrag'] }))).toEqual([]);
  });

  it('meldet einen Namen, den die Tabelle nicht kennt', () => {
    expect(
      collectCreateProblems([formular({ fields: ['betrag', 'notiz'] })], models)
    ).toMatchObject([
      {
        severity: 'error',
        messageKey: 'problems.formFieldUnknown',
        messageParams: { field: 'notiz' },
      },
    ]);
  });

  it('schweigt bei einem Formular, das nur anzeigt — es speichert nie', () => {
    expect(keys(formular({ readOnly: true, fields: ['betrag', 'kunde_name'] }))).toEqual([]);
  });

  it('zählt Einträge ohne Namen zusammen — sie erscheinen nicht', () => {
    expect(
      collectCreateProblems(
        [formular({ fields: [{ label: 'A' }, { field: 'b' }, 'betrag'] })],
        models
      )
    ).toMatchObject([{ messageKey: 'problems.formFieldNameless', messageParams: { count: 2 } }]);
  });

  it('weist bei einer eigenen Aktion nur auf ein unbeschriebenes Feld hin', () => {
    const cfg = { submitActionId: 5, fields: ['betrag', 'grund', { name: 'text', label: 'Text' }] };
    expect(collectCreateProblems([formular(cfg)], models)).toMatchObject([
      {
        severity: 'warning',
        messageKey: 'problems.formFieldUndescribed',
        messageParams: { field: 'grund' },
      },
    ]);
  });
});

describe('Einbindung in die Seitenprüfung', () => {
  it('läuft in collectPageProblems — aber nur mit den Datenmodellen', () => {
    const el = tabelle({ addRow: {} }, [betrag]);
    expect(collectPageProblems([el]).map((p) => p.messageKey)).not.toContain(
      'problems.addRowNoTarget'
    );
    expect(
      collectPageProblems([el], undefined, undefined, undefined, models).map((p) => p.messageKey)
    ).toContain('problems.addRowNoTarget');
  });
});
