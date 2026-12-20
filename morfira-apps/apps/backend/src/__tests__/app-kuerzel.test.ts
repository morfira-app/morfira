import { describe, expect, it, vi } from 'vitest';
import { freiesAppKuerzel } from '../services/app-kuerzel.js';

/** A database in which exactly the named abbreviations are taken. */
function db(vergeben: string[]) {
  return {
    query: vi.fn(async (_sql: string, werte: unknown[]) => ({
      rows: [],
      rowCount: vergeben.includes(String(werte[0])) ? 1 : 0,
    })),
  } as never;
}

describe('freiesAppKuerzel — eine Vorlage lässt sich mehrmals übernehmen, ohne nach einem Kürzel zu fragen', () => {
  it('nimmt das Kürzel des Bündels, wenn es frei ist', async () => {
    expect(await freiesAppKuerzel(db([]), 'architekturbuero')).toBe('architekturbuero');
  });

  it('hängt -2, -3 … an, solange das Kürzel vergeben ist', async () => {
    expect(await freiesAppKuerzel(db(['inventar']), 'inventar')).toBe('inventar-2');
    expect(await freiesAppKuerzel(db(['inventar', 'inventar-2']), 'inventar')).toBe('inventar-3');
  });

  it('überspringt ein von der Plattform reserviertes Kürzel', async () => {
    expect(await freiesAppKuerzel(db([]), 'templates')).toBe('templates-2');
  });

  it('bleibt bei langen Kürzeln innerhalb der 100 Zeichen', async () => {
    const lang = 'a'.repeat(100);
    const k = await freiesAppKuerzel(db([lang]), lang);
    expect(k).toHaveLength(100);
    expect(k.endsWith('-2')).toBe(true);
  });
});
