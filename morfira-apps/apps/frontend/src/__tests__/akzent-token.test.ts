// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Guard for ADR 0526: every color class of the accent family (`bg-accent`, `text-accent`,
 * `ring-accent`, `border-t-accent`, `text-accent-contrast` …) needs a token `--color-…` in the
 * theme. If it is missing, Tailwind generates **no** color — silently, with no error at build time. That is how
 * primary buttons in Notebook, Agents and Oversight were white on white and the drop markers while dragging
 * invisible, until the walkthrough for phase D showed it.
 */

const SRC = join(__dirname, '..');
const CSS = readFileSync(join(SRC, 'index.css'), 'utf8');
const KLASSE =
  /\b(?:bg|text|border(?:-[trblxy])?|ring|outline|fill|stroke|divide|decoration|from|via|to|accent|caret)-(accent(?:-[a-z]+)*)\b/g;

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : dateien(pfad);
    return /\.(tsx?|css)$/.test(name) ? [pfad] : [];
  });
}

describe('Akzentfarbe als Theme-Token (ADR 0526)', () => {
  it('jede verwendete Akzent-Klasse hat ihr Token', () => {
    const genutzt = new Set<string>();
    for (const datei of dateien(SRC)) {
      for (const m of readFileSync(datei, 'utf8').matchAll(KLASSE)) genutzt.add(m[1]!);
    }
    expect(genutzt.has('accent')).toBe(true); // the control check: the guard finds them at all
    const fehlen = [...genutzt].filter((name) => !CSS.includes(`--color-${name}:`));
    expect(fehlen, `Akzent-Klassen ohne Token in index.css: ${fehlen.join(', ')}`).toEqual([]);
  });

  it('das Token folgt dem Erscheinungsbild der App, mit dem üblichen Blau als Rückfall', () => {
    expect(CSS).toContain('--color-accent: var(--app-accent, #2563eb);');
    expect(CSS).toContain('--color-accent-contrast: var(--accent-contrast, #fff);');
  });
});
