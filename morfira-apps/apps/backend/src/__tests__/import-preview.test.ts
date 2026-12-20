import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../db/pool.js';
import { previewFile } from '../services/file-parsers/service.js';

/**
 * The import preview: the same file, the same settings — **without** writing.
 *
 * It is the answer to the failure that no error message catches: with a wrong delimiter the import
 * **succeeds** and creates a table with a single column. Only a look at the detected fields makes
 * that visible, and the warning even says so.
 */
describe('previewFile', () => {
  it('meldet Felder, Zeilenzahl und die ersten Zeilen', async () => {
    const preview = await previewFile('csv', 'name,ort\nAda,Bonn\nGrace,Köln');
    expect(preview.fields).toEqual(['name', 'ort']);
    expect(preview.rowCount).toBe(2);
    expect(preview.rows[0]).toEqual({ name: 'Ada', ort: 'Bonn' });
    expect(preview.warnings).toEqual([]);
  });

  it('warnt bei genau einem erkannten Feld — das Erkennungsmerkmal des falschen Trennzeichens', async () => {
    // Semicolon file, explicitly read as comma: formally valid, nonsense in substance.
    const preview = await previewFile('csv', 'name;ort\nAda;Bonn', {
      formatOptions: { delimiter: 'comma' },
    });
    expect(preview.fields).toEqual(['name;ort']);
    expect(preview.warnings.map((w) => w.code)).toContain('single_field');
  });

  it('warnt, wenn die Kopfzeile abgeschaltet ist und alle Spalten namenlos sind', async () => {
    const preview = await previewFile('csv', 'Ada,42\nGrace,38', {
      formatOptions: { header: false },
    });
    expect(preview.warnings.map((w) => w.code)).toContain('unnamed_fields');
  });

  it('warnt, wenn die Datei keine Datenzeile ergibt', async () => {
    const preview = await previewFile('csv', 'name,ort\n');
    expect(preview.rowCount).toBe(0);
    expect(preview.warnings.map((w) => w.code)).toContain('no_rows');
  });

  it('zeigt höchstens zehn Zeilen — eine Vorschau bleibt eine Vorschau', async () => {
    const lines = ['n', ...Array.from({ length: 40 }, (_, i) => String(i))].join('\n');
    const preview = await previewFile('csv', lines);
    expect(preview.rowCount).toBe(40);
    expect(preview.rows).toHaveLength(10);
  });

  it('reicht den Lesefehler mit Fundstelle durch (sie ist die eigentliche Auskunft)', async () => {
    await expect(previewFile('csv', 'a,b\n1,2,3')).rejects.toMatchObject({
      code: 'row_length',
      detail: { row: 2 },
    });
  });

  it('ein unbekanntes Format ist ein Lesefehler, kein Absturz', async () => {
    await expect(previewFile('gedcom', 'x')).rejects.toMatchObject({ code: 'bad_structure' });
  });
});

/**
 * The preview against the data model of the target table — the view that was missing so far.
 *
 * Until now it showed the columns of the file and said nothing about whether they fit the target.
 * The user saw a flawless preview, pressed “Importieren” (import) and got “nr: required”.
 */
/** Fields of the collection `filme`. */
const FILME_FIELDS = [
  { name: 'nr', type: 'number', label: 'Nr', required: true },
  { name: 'titel', type: 'text', label: 'Titel' },
];

/**
 * Database of the preview: the resolution of the collection table (ADR 0211, schema `kino`)
 * carries the fields along; all other queries are answered by `rest`.
 */
function mitTabelle(rest: (sql: string) => { rows: unknown[] } = () => ({ rows: [] })): void {
  vi.mocked(pool.query).mockImplementation(((sql: string) =>
    Promise.resolve(
      String(sql).includes('JOIN app.application_record_schema')
        ? {
            rows: [
              { db_schema: 'kino', collection: 'filme', fields: FILME_FIELDS, key_field: null },
            ],
            rowCount: 1,
          }
        : rest(String(sql))
    )) as never);
}

describe('previewFile (Abgleich mit dem Datenmodell)', () => {
  /** Schema row, as the resolution reads it. */
  function withSchema(): void {
    mitTabelle((sql) =>
      sql.includes('application_record_schema')
        ? { rows: [{ collection: 'filme', fields: FILME_FIELDS, key_field: null }] }
        : { rows: [] }
    );
  }

  it('schlägt die Zuordnung über die Beschriftung vor (Kopfzeile „Nr" → Feld `nr`)', async () => {
    withSchema();
    const preview = await previewFile('csv', 'Nr,Titel\n1,Ada', {
      appId: 1,
      collection: 'filme',
    });
    expect(preview.target?.suggestion).toEqual({ Nr: 'nr', Titel: 'titel' });
    // The preview rows already show the result of the mapping — that is, what will be written.
    expect(preview.sourceFields).toEqual(['Nr', 'Titel']);
    expect(preview.fields).toEqual(['nr', 'titel']);
    expect(preview.rows[0]).toEqual({ nr: '1', titel: 'Ada' });
    expect(preview.warnings).toEqual([]);
  });

  it('meldet ein Pflichtfeld ohne Quelle, statt es beim Import auffliegen zu lassen', async () => {
    withSchema();
    const preview = await previewFile('csv', 'Titel,Bemerkung\nAda,egal', {
      appId: 1,
      collection: 'filme',
      columnMapping: { Titel: 'titel', Bemerkung: '' },
    });
    const codes = preview.warnings.map((w) => w.code);
    expect(codes).toContain('missing_required');
    expect(codes).toContain('unmapped_columns');
    expect(preview.warnings.find((w) => w.code === 'missing_required')?.detail).toBe('nr');
  });

  it('ohne Zieltabelle bleibt es beim reinen Dateiblick — kein erfundener Abgleich', async () => {
    const preview = await previewFile('csv', 'Nr,Titel\n1,Ada');
    expect(preview.target).toBeUndefined();
    expect(preview.fields).toEqual(['Nr', 'Titel']);
  });
});

/**
 * The tally of the preview (ADR 0077): what the import would do, **before** it does it. It is the
 * countermeasure to “Alles ersetzen” (replace everything) — not hiding the function, but the
 * number.
 */
describe('previewFile — Bilanz', () => {
  it('rechnet neu gegen aktualisiert am vorhandenen Bestand', async () => {
    mitTabelle((sql) => {
      if (/count\(\*\)/i.test(sql)) return { rows: [{ count: '9' }] };
      if (sql.includes('record_key = ANY')) return { rows: [{ record_key: '1' }] };
      return { rows: [] };
    });

    const preview = await previewFile('csv', 'nr,titel\n1,Ada\n2,Grace', {
      appId: 1,
      collection: 'filme',
      keyField: 'nr',
      mode: 'upsert',
    });

    expect(preview.balance).toMatchObject({ created: 1, updated: 1, removed: 9, keyless: 0 });
  });

  it('nennt auch im Ergänzen-Modus, was ein Ersetzen kosten würde', async () => {
    mitTabelle((sql) => (/count\(\*\)/i.test(sql) ? { rows: [{ count: '4812' }] } : { rows: [] }));

    const preview = await previewFile('csv', 'nr,titel\n1,Ada', {
      appId: 1,
      collection: 'filme',
      mode: 'upsert',
    });

    // The number must be there BEFORE anyone switches to “alles ersetzen” (replace everything) —
    // afterwards it is a damage report.
    expect(preview.balance?.removed).toBe(4812);
  });

  it('zählt Zeilen ohne Wert im Schlüsselfeld gesondert', async () => {
    mitTabelle((sql) => (/count\(\*\)/i.test(sql) ? { rows: [{ count: '0' }] } : { rows: [] }));

    const preview = await previewFile('csv', 'nr,titel\n1,Ada\n,Grace', {
      appId: 1,
      collection: 'filme',
      keyField: 'nr',
      mode: 'upsert',
    });

    // They would get a new UUID on every run — that is not an update but a duplication in
    // installments.
    expect(preview.balance).toMatchObject({ keyless: 1, created: 2, updated: 0 });
  });
});
