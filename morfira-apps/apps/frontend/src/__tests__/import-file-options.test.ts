// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  defaultOptionValues,
  isCustomValue,
  mergeMappingSuggestion,
  optionsForRequest,
  type FormatOption,
} from '../features/admin/records/import-options.js';
import { decodeText, guessFormat } from '../features/admin/records/read-file-content.js';

/**
 * The two things that the import dialog **decides** before anything goes over the wire:
 * which settings travel along and how a file's bytes become text.
 */

const CSV: FormatOption = {
  format: 'csv',
  label: 'CSV',
  binary: false,
  options: [
    {
      key: 'delimiter',
      type: 'select',
      default: 'auto',
      choices: ['auto', 'comma', 'semicolon'],
      allowCustom: true,
    },
    { key: 'header', type: 'boolean', default: true },
  ],
};

describe('Format-Einstellungen (pur)', () => {
  it('startet mit den Vorgaben des Parsers — sichtbar, nicht nur angenommen', () => {
    expect(defaultOptionValues(CSV)).toEqual({ delimiter: 'auto', header: true });
    expect(defaultOptionValues(undefined)).toEqual({});
  });

  it('schickt nur, was vom Standard abweicht (und nichts aus einem anderen Format)', () => {
    expect(optionsForRequest(CSV, { delimiter: 'auto', header: true })).toEqual({});
    expect(optionsForRequest(CSV, { delimiter: 'semicolon', header: true })).toEqual({
      delimiter: 'semicolon',
    });
    // `headerRow` belongs to xlsx — it would have no business in a CSV call.
    expect(optionsForRequest(CSV, { delimiter: 'auto', headerRow: 3 })).toEqual({});
  });

  it('erkennt einen freien Wert — sonst klappte das Textfeld beim Tippen wieder zu', () => {
    const choices = ['auto', 'comma', 'semicolon'];
    expect(isCustomValue('comma', choices)).toBe(false);
    expect(isCustomValue('^', choices)).toBe(true);
    // The empty intermediate state right after choosing “anderes Zeichen…” (other character…) counts as free.
    expect(isCustomValue('', choices)).toBe(true);
  });
});

describe('Datei lesen', () => {
  function bytes(...values: number[]): ArrayBuffer {
    return new Uint8Array(values).buffer;
  }

  it('dekodiert Windows-1252, wo UTF-8 scheitern würde („Müller")', () => {
    // 'M', 0xFC (ü in cp1252), 'l', 'l', 'e', 'r' — as UTF-8 0xFC is an invalid sequence.
    const buffer = bytes(0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72);
    expect(decodeText(buffer, 'auto')).toBe('Müller');
    expect(decodeText(buffer, 'windows-1252')).toBe('Müller');
    // Without a choice (as `File.text()` does it) a replacement character would arise — exactly the silent loss.
    expect(decodeText(buffer, 'utf-8')).toContain('�');
  });

  it('nimmt gültiges UTF-8 unverändert — ein BOM ist Beweis und verschwindet dabei', () => {
    const utf8 = new TextEncoder().encode('Müller');
    expect(decodeText(utf8.buffer as ArrayBuffer, 'auto')).toBe('Müller');
    // The decoder swallows the BOM; so it no longer stands in the first field name of the
    // header row either — exactly the place where it would otherwise stick as an invisible character.
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    expect(decodeText(withBom.buffer as ArrayBuffer, 'auto')).toBe('Müller');
  });

  it('rät das Format aus der Endung, aber nur unter den vorhandenen', () => {
    expect(guessFormat('kunden.CSV', ['csv', 'json'])).toBe('csv');
    expect(guessFormat('mappe.xlsx', ['csv', 'json'])).toBeUndefined();
    expect(guessFormat('ohne-endung', ['csv'])).toBeUndefined();
  });
});

/**
 * The mapping must not overwrite a choice that has been made: the server sends its suggestion
 * again with **every** preview — adopted blindly, a column changed by hand would jump back
 * at the next keystroke.
 */
describe('mergeMappingSuggestion', () => {
  it('übernimmt den Vorschlag für neue Spalten', () => {
    expect(mergeMappingSuggestion({}, { Nr: 'nr', Titel: 'titel' })).toEqual({
      Nr: 'nr',
      Titel: 'titel',
    });
  });

  it('lässt bereits entschiedene Spalten unangetastet — auch das ausdrückliche „nicht importieren"', () => {
    const current = { Nr: 'titel', Titel: '' };
    expect(mergeMappingSuggestion(current, { Nr: 'nr', Titel: 'titel' })).toEqual(current);
  });

  it('folgt den Spalten der Datei: verschwundene fallen weg, neue kommen dazu', () => {
    const merged = mergeMappingSuggestion({ Alt: 'x' }, { Neu: 'neu' });
    expect(merged).toEqual({ Neu: 'neu' });
  });
});
