import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childRows } from '../features/page-viewer/reload-context.js';

/**
 * ADR 0272 (Dachdecker demo D6): children of a container read only `liveData` — what the server resolved
 * at page load (`initialData`) never reached them. A `record-form` in the dialog with
 * `?record_key=…` stood empty in create mode, and “Speichern” (save) created a second record.
 */
describe('childRows', () => {
  it('nimmt die Daten des Seiten-Loads, solange nichts nachgeladen wurde', () => {
    expect(childRows({ liveData: {}, initialData: { 7: [{ record_key: 'K-1003' }] } }, 7)).toEqual([
      { record_key: 'K-1003' },
    ]);
  });

  it('bevorzugt nachgeladene Daten — auch eine leere Antwort', () => {
    const ctx = { liveData: { 7: [] as unknown[] }, initialData: { 7: [{ a: 1 }] } };
    expect(childRows(ctx, 7)).toEqual([]);
  });

  it('liefert ohne beides eine leere Liste', () => {
    expect(childRows({ liveData: {} }, 7)).toEqual([]);
  });
});

describe('Container-Elemente lesen ihre Kinder-Daten über childRows', () => {
  const elementeDir = join(dirname(fileURLToPath(import.meta.url)), '../features/elements');

  function tsxDateien(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const pfad = join(dir, name);
      if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : tsxDateien(pfad);
      return pfad.endsWith('.tsx') ? [pfad] : [];
    });
  }

  it('kein Element reicht liveData[…] direkt an ElementChild weiter', () => {
    const verstoesse = tsxDateien(elementeDir).filter((pfad) => {
      const text = readFileSync(pfad, 'utf8');
      return text.includes('<ElementChild') && /childData=\{liveData\[/.test(text);
    });
    expect(verstoesse).toEqual([]);
  });

  it('jedes Element mit ElementChild nutzt childRows', () => {
    const ohne = tsxDateien(elementeDir).filter((pfad) => {
      const text = readFileSync(pfad, 'utf8');
      return /<ElementChild\b/.test(text) && !text.includes('childRows(');
    });
    expect(ohne).toEqual([]);
  });
});
