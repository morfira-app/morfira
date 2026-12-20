// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FELD_EINZEILIG, FELD_KLASSE } from '../features/elements/input/feld-stil.js';

/**
 * ADR 0371 — the six input building blocks share a field class. They had already drifted apart
 * (font color), and without a fixed line height a select stood 1 px taller than a text field.
 */
const DIR = join(__dirname, '../features/elements/input');
const BAUSTEINE = [
  'TextInputElement.tsx',
  'NumberInputElement.tsx',
  'DropdownElement.tsx',
  'DatePickerElement.tsx',
  'DateRangeElement.tsx',
  'MultiSelectElement.tsx',
];

describe('Feld-Klasse', () => {
  it('nennt die Zeilenhöhe — sonst nimmt ein <select> die des Browsers', () => {
    expect(FELD_KLASSE.split(' ')).toContain('leading-5');
  });

  it('einzeilige Felder haben eine feste Höhe — Chrome ignoriert die Zeilenhöhe eines <select>', () => {
    expect(FELD_EINZEILIG.split(' ')).toContain('h-9.5');
  });

  it.each(BAUSTEINE)('%s nutzt sie statt einer eigenen Kette', (datei) => {
    const quelle = readFileSync(join(DIR, datei), 'utf8');
    // The multi-select is multi-line (`size`) and gets no fixed height.
    expect(quelle).toContain(
      datei === 'MultiSelectElement.tsx' ? 'className={FELD_KLASSE}' : 'className={FELD_EINZEILIG}'
    );
    expect(quelle).not.toContain('px-3 py-2 border border-gray-300');
  });
});
