// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  collectWriteTargetIssues,
  sqlSelectsRecordKey,
  suggestTargetFromSql,
} from '../features/page-editor/table-config/write-target.js';

/**
 * Guard for the write target (ADR 0228): A table reads via SQL and writes into a chosen
 * table of the data model. The editor only **suggests** the target from the SQL text and says in advance
 * what writing would fail on — a missing `record_key` and editable columns that
 * do not exist in the target table.
 */

const COLLECTIONS = ['kunden', 'rechnungen'];

describe('suggestTargetFromSql', () => {
  it('schlägt die Tabelle hinter dem ersten FROM vor, wenn sie zum Datenmodell gehört', () => {
    expect(suggestTargetFromSql('SELECT * FROM rechnungen WHERE betrag > 0', COLLECTIONS)).toBe(
      'rechnungen'
    );
    expect(
      suggestTargetFromSql(
        'select r.record_key, r.nummer, k.name from rechnungen r join kunden k on k.record_key = r.kunde',
        COLLECTIONS
      )
    ).toBe('rechnungen');
  });

  it('streift Schema-Präfix und Anführungszeichen ab', () => {
    expect(suggestTargetFromSql('SELECT * FROM app_buero."rechnungen"', COLLECTIONS)).toBe(
      'rechnungen'
    );
    expect(suggestTargetFromSql('SELECT * FROM "Kunden"', COLLECTIONS)).toBe('kunden');
  });

  it('schlägt nichts vor, was keine Tabelle des Datenmodells ist', () => {
    expect(suggestTargetFromSql('SELECT * FROM offene_posten', COLLECTIONS)).toBeNull();
    expect(suggestTargetFromSql('SELECT 1', COLLECTIONS)).toBeNull();
    expect(suggestTargetFromSql('', COLLECTIONS)).toBeNull();
  });

  it('lässt sich von Kommentaren und Zeichenketten nicht täuschen', () => {
    expect(
      suggestTargetFromSql("-- from kunden\nSELECT 'from kunden' AS x FROM rechnungen", COLLECTIONS)
    ).toBe('rechnungen');
    expect(suggestTargetFromSql('/* from kunden */ SELECT 1', COLLECTIONS)).toBeNull();
  });
});

describe('sqlSelectsRecordKey', () => {
  it('erkennt record_key beim Namen und den Stern', () => {
    expect(sqlSelectsRecordKey('SELECT r.record_key, nummer FROM rechnungen r')).toBe(true);
    expect(sqlSelectsRecordKey('SELECT * FROM rechnungen')).toBe(true);
    expect(sqlSelectsRecordKey('SELECT r.* , k.name FROM rechnungen r JOIN kunden k ON true')).toBe(
      true
    );
  });

  it('zählt einen Kommentar oder ein Literal nicht als Schlüssel', () => {
    expect(sqlSelectsRecordKey('SELECT nummer FROM rechnungen -- record_key fehlt')).toBe(false);
    expect(sqlSelectsRecordKey("SELECT 'record_key' AS x, nummer FROM rechnungen")).toBe(false);
  });
});

describe('collectWriteTargetIssues', () => {
  const base = {
    sql: 'SELECT record_key, nummer, betrag, kunde_name FROM rechnungen',
    target: 'rechnungen',
    targetFields: ['nummer', 'betrag', 'kunde'],
  };

  it('meldet ohne Ziel nichts — dann greift der Hinweis am Aktions-Picker', () => {
    expect(
      collectWriteTargetIssues({
        ...base,
        target: '',
        columns: [{ field: 'kunde_name', edit: { editable: true } }],
      })
    ).toEqual([]);
  });

  it('meldet bearbeitbare Spalten, die es in der Zieltabelle nicht gibt, mit ihrem Titel', () => {
    const issues = collectWriteTargetIssues({
      ...base,
      columns: [
        { field: 'nummer', edit: { editable: true } },
        { field: 'kunde_name', title: 'Kunde', edit: { editable: true } },
        // Shown read only — no finding.
        { field: 'summe_brutto' },
        { field: 'ort', edit: { editable: false } },
      ],
    });
    expect(issues).toEqual([{ level: 'error', code: 'notInTarget', fields: ['Kunde'] }]);
  });

  it('warnt, wenn die Abfrage den record_key nicht liefert', () => {
    const issues = collectWriteTargetIssues({
      ...base,
      sql: 'SELECT nummer, betrag FROM rechnungen',
      columns: [{ field: 'betrag', edit: { editable: true } }],
    });
    expect(issues).toEqual([{ level: 'warning', code: 'noRecordKey' }]);
  });

  it('prüft ohne SQL-Text (API, externe Verbindung) und ohne geladenes Modell nichts davon', () => {
    expect(
      collectWriteTargetIssues({
        sql: '',
        target: 'rechnungen',
        targetFields: undefined,
        columns: [{ field: 'irgendwas', edit: { editable: true } }],
      })
    ).toEqual([]);
  });
});

describe('collectWriteTargetIssues: Verweis-Spalte (ADR 0641)', () => {
  const pruefe = (inputType: 'reference' | 'text') =>
    collectWriteTargetIssues({
      sql: 'SELECT r.record_key, k.name AS kunde_label FROM rechnungen r JOIN kunden k ON true',
      target: 'rechnungen',
      columns: [{ field: 'kunde_label', title: 'Kunde', edit: { editable: true, inputType } }],
      targetFields: ['nummer', 'kunde'],
    });

  it('zählt das Feld, das sie schreibt — nicht die Bezeichnung, die sie zeigt', () => {
    expect(pruefe('reference')).toEqual([]);
    // As a text field the label itself would be sent, and the store does not know it.
    expect(pruefe('text')).toEqual([{ level: 'error', code: 'notInTarget', fields: ['Kunde'] }]);
  });
});
