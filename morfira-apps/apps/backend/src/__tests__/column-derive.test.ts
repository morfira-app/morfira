import { describe, it, expect } from 'vitest';
import type { RecordField } from '@morfira/zod-schemas';

import { deriveColumn, deriveColumns } from '../services/records/column-derive.js';
import { buildCrudPage } from '../services/crud-generator.js';

/**
 * Columns from the data model (ADR 0080).
 *
 * Until now, "columns from the table" carried only the field name and title; filter type, format and
 * select values were manual work — **although they are in the schema**. Exactly the finishing touch that turns
 * a raw table into a usable list.
 */

const field = (over: Partial<RecordField>): RecordField =>
  ({ name: 'f', type: 'text', ...over }) as RecordField;

describe('deriveColumn', () => {
  it('nimmt die Beschriftung als Titel — sonst den Feldnamen', () => {
    expect(deriveColumn(field({ name: 'nr', label: 'Nummer' })).title).toBe('Nummer');
    expect(deriveColumn(field({ name: 'nr' })).title).toBe('nr');
  });

  it('leitet den Filtertyp aus dem Feldtyp ab', () => {
    expect(deriveColumn(field({ type: 'number' })).filter?.type).toBe('number');
    expect(deriveColumn(field({ type: 'date' })).filter?.type).toBe('date');
    expect(deriveColumn(field({ type: 'datetime' })).filter?.type).toBe('datetime');
    expect(deriveColumn(field({ type: 'boolean' })).filter?.type).toBe('boolean');
    expect(deriveColumn(field({ type: 'text' })).filter?.type).toBe('text');
  });

  it('gibt Ja/Nein, Datum und Zeitpunkt ihr Anzeigeformat (ADR 0262)', () => {
    // Raw, the list showed `true`/`false` and `2022-03-15` — readable is ✓/✗ and 15.03.2022.
    expect(deriveColumn(field({ type: 'boolean' })).formatter).toEqual({
      type: 'tickCross',
      params: { allowEmpty: true },
    });
    expect(deriveColumn(field({ type: 'date' })).formatter).toEqual({
      type: 'datetime',
      params: { dateStyle: 'medium' },
    });
    expect(deriveColumn(field({ type: 'datetime' })).formatter).toEqual({
      type: 'datetime',
      params: { dateStyle: 'medium', timeStyle: 'short' },
    });
    // Text shows its value as it is.
    expect(deriveColumn(field({ type: 'text' })).formatter).toBeUndefined();
  });

  it('zeigt eine Auswahl als Plakette und liest Geld aus der Beschriftung (ADR 0477)', () => {
    // The same rule as when building (`formatAusFeld`): the demo apps wrote the currency into the
    // label ("Angebot netto (EUR)"), and select values stood as raw text in the cell.
    expect(deriveColumn(field({ type: 'select', options: ['offen'] })).formatter).toEqual({
      type: 'badge',
    });
    expect(deriveColumn(field({ type: 'number', label: 'Netto (EUR)' })).formatter?.type).toBe(
      'money'
    );
    // A year stays without a thousands separator — and is still right-aligned.
    const jahr = deriveColumn(field({ name: 'baujahr', type: 'number' }));
    expect(jahr.formatter).toBeUndefined();
    expect(jahr.align).toBe('right');
  });

  it('formatiert Zahlen nach ihrer Einheit (Demo-Befund L9/A3)', () => {
    // Raw it was "2.2" instead of "2,20 €", and an assistant reached for money formatting for amounts of hours.
    expect(deriveColumn(field({ type: 'number' })).formatter).toEqual({ type: 'number' });
    expect(deriveColumn(field({ type: 'number', unit: '€' })).formatter).toEqual({
      type: 'money',
      params: { currency: 'EUR', precision: 2 },
    });
    expect(deriveColumn(field({ type: 'number', unit: 'EUR netto' })).formatter?.type).toBe(
      'money'
    );
    expect(deriveColumn(field({ type: 'number', unit: '%' })).formatter).toEqual({
      type: 'percent',
      params: { factor: false },
    });
    expect(deriveColumn(field({ type: 'number', unit: 'Stunden' })).formatter).toEqual({
      type: 'number',
      params: { suffix: ' Stunden' },
    });
  });

  it('gibt einem select seine Auswahlwerte aus dem Schema mit', () => {
    // The core: a select filter that does not know the values is a text field with extra steps.
    const col = deriveColumn(field({ type: 'select', options: ['offen', 'erledigt'] }));
    expect(col.filter).toEqual({ type: 'select', options: ['offen', 'erledigt'] });
    expect(col.edit).toEqual({
      editable: true,
      inputType: 'select',
      options: ['offen', 'erledigt'],
    });
  });

  it('stellt Zahlen rechts — dort lassen sie sich vergleichen', () => {
    expect(deriveColumn(field({ type: 'number' })).align).toBe('right');
  });

  it('zeigt bei einer Beziehung das Label, nicht den Fremdschlüssel', () => {
    const col = deriveColumn(
      field({
        name: 'kunde',
        type: 'reference',
        reference: { collection: 'kunden', display: 'name' },
      })
    );
    expect(col.field).toBe('kunde_label');
  });

  it('bleibt ohne Anzeigefeld beim Schlüssel — ein `_label` entstünde nie (D16)', () => {
    const col = deriveColumn(
      field({ name: 'kunde', type: 'reference', reference: { collection: 'kunden' } })
    );
    expect(col.field).toBe('kunde');
  });

  it('schreibt Bearbeiten in der Form, die die Tabelle liest (ADR 0200)', () => {
    // Until 2026-10 this had `{ type: 'number' }` — the runtime reads `editable` + `inputType`,
    // so derived columns were never editable.
    const col = deriveColumn(field({ type: 'number' }));
    expect(col.edit).toEqual({ editable: true, inputType: 'number' });
    expect(col.edit).not.toHaveProperty('type');
    expect(col).not.toHaveProperty('editable');
  });

  it('leitet den Eingabetyp aus dem Feldtyp ab', () => {
    const typ = (type: RecordField['type'], over: Partial<RecordField> = {}) =>
      deriveColumn(field({ type, ...over })).edit?.inputType;
    expect(typ('text')).toBe('text');
    expect(typ('number')).toBe('number');
    expect(typ('boolean')).toBe('checkbox');
    expect(typ('date')).toBe('date');
    // Edited via `date`, a point in time would silently lose its time of day.
    expect(typ('datetime')).toBe('datetime');
    expect(typ('select', { options: ['a'] })).toBe('select');
    // A select field without values: free text instead of an empty list.
    expect(typ('select', { options: [] })).toBe('text');
  });

  it('übernimmt Pflicht aus dem Modell — außer beim Häkchen, das nie leer ist', () => {
    expect(deriveColumn(field({ required: true })).edit?.required).toBe(true);
    expect(deriveColumn(field({})).edit).not.toHaveProperty('required');
    expect(deriveColumn(field({ type: 'boolean', required: true })).edit).not.toHaveProperty(
      'required'
    );
  });

  it('macht das Schlüsselfeld zu „nur beim Anlegen"', () => {
    const cols = deriveColumns([field({ name: 'nr' }), field({ name: 'titel' })], {
      keyField: 'nr',
    });
    expect(cols[0]!.edit?.scope).toBe('create');
    expect(cols[1]!.edit).not.toHaveProperty('scope');
  });

  it('belegt mit einer einfachen Vorgabe des Modells vor — Objekte nicht', () => {
    expect(deriveColumn(field({ default: 'offen' })).edit?.defaultValue).toBe('offen');
    expect(deriveColumn(field({ type: 'number', default: 0 })).edit?.defaultValue).toBe('0');
    expect(deriveColumn(field({ type: 'boolean', default: true })).edit?.defaultValue).toBe('true');
    expect(deriveColumn(field({ default: { a: 1 } })).edit).not.toHaveProperty('defaultValue');
    expect(deriveColumn(field({ default: '' })).edit).not.toHaveProperty('defaultValue');
  });

  it('lässt eine Beziehung über ihre Spalte auswählen — Pflicht wie im Modell (ADR 0641)', () => {
    // Until then the column had no `edit`: a generated page never asked for a required customer,
    // and every new record failed on it (BP1).
    const col = deriveColumn(
      field({
        name: 'kunde',
        type: 'reference',
        required: true,
        reference: { collection: 'kunden', display: 'name' },
      })
    );
    expect(col).toMatchObject({
      field: 'kunde_label',
      edit: { editable: true, inputType: 'reference', required: true },
    });
  });

  it('lässt eine Beziehung ohne Zieltabelle ohne Eingabe — das Modell ist dort unfertig', () => {
    expect(deriveColumn(field({ name: 'kunde', type: 'reference' })).edit).toBeUndefined();
  });

  it('behält die Reihenfolge des Datenmodells', () => {
    const cols = deriveColumns([field({ name: 'a' }), field({ name: 'b' }), field({ name: 'c' })]);
    expect(cols.map((c) => c.field)).toEqual(['a', 'b', 'c']);
  });
});

describe('deriveColumn: Auto-Wert (ADR 0259)', () => {
  it('bietet keine Eingabe an — weder beim Anlegen noch in der Zelle', () => {
    const col = deriveColumn(
      field({ name: 'nummer', type: 'text', required: true, auto: { kind: 'sequence' } }),
      { keyField: 'nummer' }
    );
    expect(col.edit).toBeUndefined();
  });
});

describe('buildCrudPage', () => {
  const fields = [
    { name: 'nr', type: 'text', required: true },
    { name: 'betrag', type: 'number' },
    { name: 'status', type: 'select', options: ['offen', 'erledigt'] },
  ];
  const tableOf = (page: ReturnType<typeof buildCrudPage>) =>
    page.elements.find((e) => e.elementType === 'table');

  it('gibt dem Detail-Formular KEINE Felder mit — es erzeugt sie aus dem Schema', () => {
    // L6: Fields passed along would be a second source of truth for fields that drifts from the page at the next
    // schema change.
    const page = buildCrudPage('rechnungen', fields, { keyField: 'nr', form: 'master-detail' });
    const form = page.elements.find((e) => e.elementType === 'record-form');
    expect(form?.config).not.toHaveProperty('fields');
  });

  it('erzeugt die Tabellenspalten aus dem Schema, samt Filtern', () => {
    const page = buildCrudPage('rechnungen', fields, { keyField: 'nr' });
    const columns = tableOf(page)?.config['columns'] as Array<Record<string, unknown>>;
    expect(columns.map((c) => c['field'])).toEqual(['nr', 'betrag', 'status']);
    expect(columns[1]!['filter']).toEqual({ type: 'number' });
    expect(columns[2]!['filter']).toEqual({ type: 'select', options: ['offen', 'erledigt'] });
  });

  it('verdrahtet Inline-Edit über die Standard-Aktion — nicht über eine generierte', () => {
    // L7 + spike V4: The route via `upsert_record` with `dataJson` breaks on a cell value with
    // quotation marks and silently corrupts `C:\temp`. `record_save_cell` does not know this detour.
    const page = buildCrudPage('rechnungen', fields, { keyField: 'nr' });
    const options = tableOf(page)?.config['options'] as Record<string, unknown>;
    expect(options['editing']).toMatchObject({ saveBuiltin: 'record_save_cell' });
  });

  it('lässt das Schlüsselfeld nur beim Anlegen zu — es zu ändern träfe einen anderen Datensatz', () => {
    // Until 2026-10 `editable` sat on the column, where the table never read it: inline edit of a
    // generated page never worked. Now in `edit`, in the runtime form (ADR 0200).
    const page = buildCrudPage('rechnungen', fields, { keyField: 'nr' });
    const columns = tableOf(page)?.config['columns'] as Array<Record<string, unknown>>;
    const edit = (f: string) => columns.find((c) => c['field'] === f)?.['edit'];
    expect(edit('nr')).toEqual({
      editable: true,
      inputType: 'text',
      required: true,
      scope: 'create',
    });
    expect(edit('betrag')).toEqual({ editable: true, inputType: 'number' });
    expect(columns.some((c) => 'editable' in c)).toBe(false);
  });
});
