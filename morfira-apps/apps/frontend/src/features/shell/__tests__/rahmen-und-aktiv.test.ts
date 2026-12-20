// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AKTIV_EINTRAG,
  AKTIV_STRICH_EINTRAG,
  AKTIV_STRICH_ZEILE,
  rahmenFlaecheClass,
} from '../mobile-nav.js';
import { shellStyle } from '../theme-vars.js';

/** ADR 0538 — frame layout, finishing touches and the active entry in the instance's color. */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const lies = (pfad: string) => readFileSync(resolve(SRC, pfad), 'utf8');

describe('Inhaltsfläche im Rahmen', () => {
  it('erst ab der Breite, ab der die Menüspalte fest steht', () => {
    for (const ab of ['md', 'lg'] as const) {
      const klassen = rahmenFlaecheClass(ab).split(' ');
      expect(klassen.every((k) => k.startsWith(`${ab}:`))).toBe(true);
      expect(klassen).toEqual(
        expect.arrayContaining([
          `${ab}:mr-2`,
          `${ab}:mb-2`,
          `${ab}:rounded-xl`,
          `${ab}:overflow-hidden`,
        ])
      );
    }
  });
  it('die Shell setzt Rahmen, Kopf-Anker und Fläche', () => {
    const shell = lies('features/shell/AppShell.tsx');
    expect(shell).toMatch(/data-shell-rahmen=\{menueAb\}/);
    expect(shell).toMatch(/data-shell-kopf\b/);
    expect(shell).toMatch(/rahmenFlaecheClass\(menueAb\)/);
    expect(shell).toMatch(/bg-shell-rahmen/);
  });
  it('index.css stellt die Kopfzeile im Rahmen auf die Rollen der Spalte um — für beide Breiten', () => {
    const css = lies('index.css');
    for (const [ab, px] of [
      ['md', '48rem'],
      ['lg', '64rem'],
    ]) {
      const block = css.slice(css.indexOf(`@media (min-width: ${px})`));
      expect(block).toContain(`[data-shell-rahmen='${ab}'] [data-shell-kopf]`);
      expect(block).toMatch(/--kopf-flaeche: transparent/);
      expect(block).toMatch(/--kopf-titel: var\(--shell-titel\)/);
    }
  });
});

describe('Vorschau der Shell im Editor (ADR 0540)', () => {
  it('ein Kasten mit data-shell-schema setzt die Rollen seines Schemas selbst', () => {
    const css = lies('index.css');
    expect(css).toMatch(/:root,\s*\[data-shell-schema\] \{\s*--shell-spalte:/);
    expect(css).toMatch(/\.dark,\s*\[data-shell-schema='dark'\] \{/);
  });
});

describe('Texturen (ADR 0541)', () => {
  it('die Spalte trägt eine Textur-Ebene, der Wrapper die Wahl', () => {
    const shell = lies('features/shell/AppShell.tsx');
    expect(shell).toMatch(/data-shell-textur=\{shellTexturVon\(branding\?\.appearance\)\}/);
    expect(shell).toMatch(/data-shell-textur-flaeche className=\{TEXTUR_FLAECHE\}/);
  });
  it('index.css: jedes Muster als Maske in der Farbe aus dem Resolver, Dateien vorhanden', () => {
    const css = lies('index.css');
    for (const t of ['koernung', 'punkte', 'linien']) {
      expect(css).toContain(`[data-shell-textur='${t}'] [data-shell-textur-flaeche]`);
    }
    expect(css).toMatch(/background-color: var\(--shell-koernung-tinte\)/);
    expect(css).toMatch(/var\(--shell-textur-tinte\) 1\.1px/);
    for (const datei of ['koernung.svg', 'hoehenlinien.svg']) {
      expect(css).toContain(`url('/shell/${datei}')`);
      const svg = readFileSync(resolve(SRC, '..', 'public', 'shell', datei), 'utf8');
      expect(svg.startsWith('<svg')).toBe(true);
      // “--” in an XML comment makes the file invalid — the browser then draws nothing
      // (finding from spike V6: a comment mentioned `--shell-…`).
      for (const kommentar of svg.match(/<!--([\s\S]*?)-->/g) ?? []) {
        expect(kommentar.slice(4, -3)).not.toContain('--');
      }
    }
  });
  it('jede Textur ist eine einzige Maskenschicht — zwei mit mask-composite kosteten 13 % (V6)', () => {
    const css = lies('index.css').replace(/\/\*[\s\S]*?\*\//g, ''); // comments may mention it
    expect(css).not.toMatch(/mask-composite/);
    const linien = css.slice(css.indexOf("[data-shell-textur='linien'] [data-shell-textur-flaeche]"));
    const regel = linien.slice(0, linien.indexOf('}'));
    expect(regel.match(/url\(/g)).toHaveLength(1);
    expect(regel).not.toMatch(/gradient/);
  });
});

describe('aktiver Eintrag (Feinschliff, E2)', () => {
  it('getönt statt gefüllt, mit Strich — nie mehr die Akzentfarbe der App', () => {
    expect(AKTIV_EINTRAG).toContain('bg-shell-aktiv');
    expect(AKTIV_STRICH_ZEILE).toContain('before:bg-shell-marke');
    expect(AKTIV_STRICH_EINTRAG).toContain('before:-left-2');
    for (const datei of [
      'features/shell/AppNav.tsx',
      'features/verwaltung/VerwaltungNav.tsx',
      'features/shell/FesterEinstieg.tsx',
    ]) {
      expect(lies(datei)).not.toMatch(/bg-\[var\(--app-accent/);
    }
  });
  it('Farbe aus der Instanz-Vorgabe allein, im Dunkeln aus dem dunklen Akzent', () => {
    // Classic (existing data, migration 301): neutral without an instance accent, with it line and ground.
    expect(shellStyle({ shell: { stil: 'klassisch' } }, 'light')).toEqual({});
    expect(shellStyle({ neutral: 'stone', shell: { stil: 'klassisch' } }, 'light')).toEqual({});
    const quelle = {
      accent: '#e8a33d',
      accentDark: '#2563eb',
      shell: { stil: 'klassisch' as const },
    };
    const hell = shellStyle(quelle, 'light') as Record<string, string>;
    const dunkel = shellStyle(quelle, 'dark') as Record<string, string>;
    expect(hell['--shell-marke']).toMatch(/^#[0-9a-f]{6}$/);
    expect(hell['--shell-aktiv']).toMatch(/^#[0-9a-f]{8}$/);
    expect(dunkel['--shell-marke']).not.toBe(hell['--shell-marke']);
  });
  it('die Shell mischt die Instanz-Farben zu den Variablen des Erscheinungsbilds', () => {
    expect(lies('features/shell/AppShell.tsx')).toMatch(
      /shellStyle\(branding\?\.appearance, theme\)/
    );
  });
});
