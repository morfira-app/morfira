import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { PDFParse } from 'pdf-parse';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { pdfExportStepSchema } from '@morfira/zod-schemas';

/**
 * ADR 0314 — `pdf_export` embeds a Unicode font.
 *
 * With the standard font Helvetica the step replaced every character above U+00FF with “?”: “1.250,00 €”
 * became “1.250,00 ?”, “Łukasz Wójcik” became “?ukasz Wójcik”. What is checked is the **generated
 * PDF itself** — its text is read back out. A test that only saw the call to `drawText`
 * would never have noticed the replacement.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-io.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { reportFontPath } = await import('../services/report-fonts.js');
type StepContext = import('../services/actions/types.js').StepContext;

function makeCtx(vars: Record<string, unknown>): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: undefined as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

async function exportText(rows: Record<string, unknown>[], title?: string) {
  const ctx = makeCtx({ rows });
  const step = pdfExportStepSchema.parse({
    type: 'pdf_export',
    sourceKey: 'rows',
    ...(title ? { title } : {}),
  });
  await getStepHandler('pdf_export')!(step, ctx);
  const bytes = Buffer.from(ctx.artifacts[0]!.base64, 'base64');
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    return { text: (await parser.getText()).text, bytes };
  } finally {
    await parser.destroy();
  }
}

// The first loading of pdfjs (text extraction) and of the font takes several seconds under parallel load.
describe('pdf_export mit eingebetteter Schrift', { timeout: 30_000 }, () => {
  it('schreibt €, typografische Zeichen und osteuropäische Namen, wie sie sind', async () => {
    const { text } = await exportText(
      [
        { kunde: 'Łukasz Wójcik', betrag: '1.250,00 €' },
        { kunde: 'Şükrü Öztürk', betrag: '„Abschlag“ – 300,00 €' },
      ],
      'Offene Posten — Oktober'
    );
    for (const erwartet of [
      'Łukasz Wójcik',
      '1.250,00 €',
      'Şükrü Öztürk',
      '„Abschlag“ – 300,00 €',
      'Offene Posten — Oktober',
    ]) {
      expect(text, erwartet).toContain(erwartet);
    }
    expect(text).not.toContain('?');
  });

  it('bettet die Schrift als Teilmenge ein, statt auf eine Standardschrift zu verweisen', async () => {
    const { bytes } = await exportText([{ a: '€' }]);
    const doc = await PDFDocument.load(bytes);
    const fonts: string[] = [];
    let eingebettet = 0;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      const typ = obj.get(PDFName.of('Type'));
      if (typ === PDFName.of('Font')) fonts.push(String(obj.get(PDFName.of('BaseFont'))));
      if (typ === PDFName.of('FontDescriptor') && obj.has(PDFName.of('FontFile2')))
        eingebettet += 1;
    }
    // pdf-lib names the subset with its own suffix (`/LiberationSans-2000`).
    expect(
      fonts.some((f) => f.startsWith('/LiberationSans')),
      fonts.join(', ')
    ).toBe(true);
    expect(fonts.some((f) => f.includes('Helvetica'))).toBe(false);
    expect(eingebettet).toBeGreaterThan(0);
    // Subset: the whole glyph set (~400 KB) does not belong in a one-line table.
    expect(bytes.length).toBeLessThan(60_000);
  });

  it('kürzt eine lange Zeile nach Zeichen, ohne ein Ersatzzeichen zu erzeugen', async () => {
    const { text } = await exportText([{ a: '€'.repeat(200) }]);
    const zeile = text.split('\n').find((l) => l.includes('€')) ?? '';
    expect(Array.from(zeile.trim()).length).toBeLessThanOrEqual(120);
    expect(zeile).not.toContain('?');
  });

  // The font is a file in the package `@morfira/report-renderer` (ADR 0318). It gets into the image
  // because `pnpm deploy` takes over all files of the package — a `files` field without `fonts` would let it
  // silently go missing there (type check and `check:imports` would not see it, only the first export in the container).
  it('bleibt im ausgelieferten Paket', () => {
    // `fonts/LiberationSans-Regular.ttf` → the package directory above it.
    const pkgPath = reportFontPath('regular').replace(/fonts\/[^/]+$/, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { files?: string[] };
    if (pkg.files !== undefined) {
      expect(pkg.files.some((f) => f === 'fonts' || f.startsWith('fonts/'))).toBe(true);
    }
    expect(
      readFileSync(
        reportFontPath('regular').replace(/[^/]+$/, 'LICENSE-LiberationSans.txt'),
        'utf8'
      )
    ).toContain('SIL Open Font License');
  });
});
