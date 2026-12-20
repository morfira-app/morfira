// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * GUARD for ADR 0495 — the wiring: the renderer marks tiles from
 * look generation 2 on (`mitKachelHoehe`), generation 1 keeps the same reference. The tracks themselves are checked by
 * `kachel-hoehe.test.ts` in `builder-shared`.
 */
const QUELLE = readFileSync(
  resolve(process.cwd(), 'src/features/page-viewer/PageRenderer.tsx'),
  'utf8'
);

describe('PageRenderer: Kachelhöhe nur ab Generation 2', () => {
  it('ruft mitKachelHoehe hinter der Generationsprüfung und rechnet das Raster damit', () => {
    expect(QUELLE).toContain(
      'const gridLayout = optikGen >= 2 ? mitKachelHoehe(mitKopf, typVon) : mitKopf;'
    );
    expect(QUELLE).toContain('const rowPlan = planGridRows(gridLayout);');
  });
});
