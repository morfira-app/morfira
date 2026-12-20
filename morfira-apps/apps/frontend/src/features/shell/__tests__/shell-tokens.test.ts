// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard for the shell tokens (ADR 0537).
 *
 * 1. Menu column, app bar and header bar no longer carry fixed gray, white or black classes —
 *    otherwise a later menu style does not reach this place. What remains stands with a reason in
 *    `ERLAUBT` (allowed).
 * 2. The assignment “Klassisch” (Classic) is literally the state before: every role points, light
 *    and dark, to the same Tailwind step that stood there as a class before. The table below is the
 *    inventory from spike V1.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const lies = (pfad: string) => readFileSync(resolve(SRC, pfad), 'utf8');

const SHELL_DATEIEN = [
  'features/shell/AppShell.tsx',
  'features/shell/AppNav.tsx',
  'features/shell/AppSwitcherModes.tsx',
  'features/shell/KontoMenue.tsx',
  'features/shell/FesterEinstieg.tsx',
  'features/shell/mobile-nav.ts',
  'features/verwaltung/VerwaltungNav.tsx',
  'features/verwaltung/VerwaltungEinstiege.tsx',
  // The shell in miniature in the appearance editor (ADR 0540) — the same roles, otherwise it shows
  // wrongly.
  'features/admin/appearance/ShellVorschau.tsx',
];

/** Fixed colors that may remain — no surface and no text of the shell itself. */
const ERLAUBT: Record<string, string> = {
  'bg-black/40': 'Abdunklung hinter dem offenen Telefon-Menü',
  'ring-black/20': 'Schattenkante des Dropdowns, in jedem Stil dunkel',
  'text-white': 'Schrift auf der Kachel einer App (Fläche = Farbe der App) und auf Blau',
};

const FESTE_FARBE =
  /(?<![\w-])(?:hover:|dark:|focus:)*(?:bg|text|border|ring|ring-offset|divide)-(?:gray-\d+|white|black)(?:\/\d+)?/g;

describe('Shell ohne feste Farben', () => {
  for (const datei of SHELL_DATEIEN) {
    it(datei, () => {
      const code = lies(datei)
        .split('\n')
        .filter((z) => !/^\s*(\*|\/\/)/.test(z)) // comments may mention old classes
        .join('\n');
      const funde = (code.match(FESTE_FARBE) ?? []).filter((k) => !(k in ERLAUBT));
      expect(funde).toEqual([]);
    });
  }
});

/**
 * Role → [light, dark] as a Tailwind step; `null` = unchanged in the dark. The roles from ADR 0537
 * are literally the state before; those from ADR 0538 are new (frame, active entry).
 */
const KLASSISCH: Record<string, [string, string | null]> = {
  // Dark since ADR 0538 gray-950 (before gray-900 = page ground — the surface in the frame disappeared).
  'shell-spalte': ['gray-800', 'gray-950'],
  'shell-leiste': ['gray-900', 'black'],
  'shell-mulde': ['gray-900', 'black/40'],
  'shell-linie': ['gray-700', 'gray-800'],
  'shell-kante': ['gray-600', 'gray-700'],
  'shell-titel': ['white', null],
  'shell-text': ['gray-300', 'gray-400'],
  'shell-text-stark': ['white', null],
  // Dark since ADR 0540 the middle of gray-400 and gray-500 (heading on gray-950 before 4.2 : 1).
  'shell-leise': [
    'gray-400',
    '=color-mix(in srgb, var(--color-gray-400) 50%, var(--color-gray-500))',
  ],
  'shell-symbol': ['gray-400', null],
  'shell-hinweis': ['gray-500', null],
  'shell-gesperrt': ['gray-500', 'gray-600'],
  'shell-hover': ['gray-700', 'gray-800'],
  'shell-ueber': ['white/10', null],
  'shell-ueber-stark': ['white/15', null],
  'shell-ring': ['white', null],
  'shell-app-text': ['gray-300', null],
  'shell-app-name': ['gray-200', null],
  'shell-zurueck': ['gray-100', null],
  'kopf-flaeche': ['white', 'gray-800'],
  'kopf-linie': ['gray-200', 'gray-700'],
  'kopf-feld': ['gray-50', 'gray-900/40'],
  'kopf-feld-kante': ['gray-300', 'gray-600'],
  'kopf-titel': ['gray-700', 'gray-200'],
  'kopf-text': ['gray-600', 'gray-300'],
  'kopf-text-stark': ['gray-900', 'white'],
  'kopf-text-aktiv': ['gray-900', 'gray-100'],
  'kopf-symbol': ['gray-500', 'gray-400'],
  'kopf-symbol-leise': ['gray-400', 'gray-500'],
  'kopf-hover': ['gray-100', 'gray-700'],
  // ADR 0538 — frame and active entry. `=` means: literal value or reference to another role.
  'shell-rahmen': ['=var(--shell-spalte)', null],
  'shell-oben': ['=var(--shell-linie)', null],
  'shell-marke': ['gray-200', null],
  'shell-aktiv': ['white/10', null],
  'shell-flaeche-kante': ['white/6', null],
  'shell-flaeche-schatten': [
    '=0 1px 2px rgb(0 0 0 / 0.3), 0 16px 40px -16px rgb(0 0 0 / 0.55)',
    null,
  ],
  'kopf-grenze': ['=var(--kopf-linie)', null],
  // ADR 0539 — image of the style “Verlauf” (gradient) (no color value).
  'shell-verlauf': ['=none', null],
  // ADR 0541 — pattern colors of the textures, invisible without a texture.
  'shell-textur-tinte': ['=transparent', null],
  'shell-koernung-tinte': ['=transparent', null],
};

/** Tailwind step → the CSS value the utility would have produced. */
function alsCss(stufe: string): string {
  if (stufe.startsWith('=')) return stufe.slice(1);
  const [farbe, anteil] = stufe.split('/');
  const variable = `var(--color-${farbe})`;
  return anteil ? `color-mix(in oklab, ${variable} ${anteil}%, transparent)` : variable;
}

/** The declarations of the shell block in `index.css`, split into `:root` and `.dark`. */
function shellBlock(): { hell: Map<string, string>; dunkel: Map<string, string> } {
  const css = lies('index.css');
  const start = css.indexOf('--shell-spalte: var(--color-gray-800)');
  expect(start).toBeGreaterThan(0);
  const rest = css.slice(start);
  const dunkelAb = rest.search(/\.dark,\s*\[data-shell-schema='dark'\] \{/);
  const ende = rest.indexOf('}', dunkelAb);
  const lese = (text: string) =>
    new Map(
      [...text.matchAll(/--((?:shell|kopf)-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()])
    );
  return { hell: lese(rest.slice(0, dunkelAb)), dunkel: lese(rest.slice(dunkelAb, ende)) };
}

describe('Belegung „Klassisch“ (ADR 0537: Stand davor; ADR 0538: Rahmen und aktiver Eintrag)', () => {
  const { hell, dunkel } = shellBlock();
  const theme = lies('index.css');

  for (const [rolle, [h, d]] of Object.entries(KLASSISCH)) {
    it(rolle, () => {
      expect(hell.get(rolle)).toBe(alsCss(h));
      expect(dunkel.get(rolle)).toBe(d === null ? undefined : alsCss(d));
      if (!['shell-flaeche-schatten', 'shell-verlauf', 'shell-textur-tinte', 'shell-koernung-tinte'].includes(rolle))
        expect(theme).toContain(`--color-${rolle}: var(--${rolle});`);
    });
  }

  it('keine Rolle ohne Eintrag im Inventar', () => {
    expect([...hell.keys()].sort()).toEqual(Object.keys(KLASSISCH).sort());
    for (const rolle of dunkel.keys()) expect(KLASSISCH).toHaveProperty(rolle);
  });
});
