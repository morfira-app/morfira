// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rule 19a / ADR 0268: The building-block palettes of the builders take height, grid and tile structure from
 * `builder-shell/palette.tsx`. Before, each class stood three times in the code; a change to one
 * palette left the others behind.
 */
const SRC = resolve(__dirname, '../..');
const PALETTEN = {
  'page-editor/EditorToolbox.tsx': ['PALETTE_GRID_CLASS', 'PaletteTileContent'],
  'page-editor/EditorShell.tsx': ['PALETTE_STRIP_CLASS'],
  'admin/report-builder/BlockPalette.tsx': ['PALETTE_GRID_CLASS', 'PaletteTileContent'],
  'admin/ReportBuilderShell.tsx': ['PALETTE_STRIP_CLASS'],
  'admin/flow-builder/FlowEditor.tsx': [
    'PALETTE_STRIP_CLASS',
    'PALETTE_GRID_CLASS',
    'PaletteTileContent',
  ],
};

describe('Baustein-Paletten der Builder', () => {
  it.each(Object.entries(PALETTEN))('%s nutzt den gemeinsamen Baustein', (datei, namen) => {
    const quelle = readFileSync(resolve(SRC, datei), 'utf8');
    for (const name of namen) expect(quelle).toContain(name);
    // No own tile grid and no own bar height alongside.
    expect(quelle).not.toMatch(/grid-cols-5|max-h-56/);
  });
});
