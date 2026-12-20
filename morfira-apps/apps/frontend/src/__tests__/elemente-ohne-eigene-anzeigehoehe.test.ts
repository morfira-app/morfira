import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// GUARD (ADR 0536): no page element calculates its height from the window height.
//
// The notebook set `height: max(32rem, calc(100dvh - 8.5rem))` — an estimate of what the
// header, page margin and page title occupy. It was off by 4 px, and the page “Notizen” (notes)
// scrolled by exactly those 4 px. It would have been wrong again with any other title height, look generation,
// open diagnostics drawer or phone header. An element reaches the bottom edge by
// filling the grid (`fillY`, ADR 0187): the shell subtracts what really stands above it,
// and the element is `h-full` in its cell.
//
// Upper limits of floating windows stay allowed (`max-h-[85vh]` on dialogs, menus): they lie
// above the page and occupy no space in the grid.

const ELEMENTE = resolve(process.cwd(), 'src/features/elements');

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : dateien(pfad);
    return /\.tsx?$/.test(name) ? [pfad] : [];
  });
}

/** A height (not an upper limit) that is derived from the viewport. */
const HOEHE_AUS_FENSTER = [
  /(?<![-\w])(?:min)?[hH]eight:\s*['"`][^'"`]*\b100d?vh\b/, // style={{ height: '…100dvh…' }}
  /(?<![-\w])(?:min-)?h-\[calc\(100d?vh/, // className="h-[calc(100dvh-…)]"
];

describe('Seiten-Elemente rechnen ihre Höhe nicht aus der Fensterhöhe', () => {
  it('kein Element setzt eine Höhe aus 100vh/100dvh', () => {
    const befunde = dateien(ELEMENTE).flatMap((datei) =>
      readFileSync(datei, 'utf8')
        .split('\n')
        .map((zeile, i) => ({ zeile, nr: i + 1 }))
        .filter(({ zeile }) => HOEHE_AUS_FENSTER.some((m) => m.test(zeile)))
        .map(({ nr }) => `${relative(ELEMENTE, datei)}:${nr}`)
    );
    expect(befunde).toEqual([]);
  });

  it('der Wächter erkennt die alte Formel des Notizbuchs (Gegenprobe)', () => {
    const alt = `      style={{ height: 'max(32rem, calc(100dvh - 8.5rem))' }}`;
    expect(HOEHE_AUS_FENSTER.some((m) => m.test(alt))).toBe(true);
    expect(HOEHE_AUS_FENSTER.some((m) => m.test('className="h-[calc(100dvh-9rem)]"'))).toBe(true);
    // Upper limits of floating windows stay allowed.
    expect(HOEHE_AUS_FENSTER.some((m) => m.test('className="max-h-[85vh] w-60"'))).toBe(false);
    expect(HOEHE_AUS_FENSTER.some((m) => m.test('max-h-[calc(100dvh-2rem)]'))).toBe(false);
  });
});
