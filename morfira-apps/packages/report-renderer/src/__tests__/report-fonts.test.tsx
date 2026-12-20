import { createElement } from 'react';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';

import { ReportDocument } from '../ReportDocument.js';
import {
  REPORT_FONT_FAMILY,
  REPORT_FONT_FILES,
  registerReportFonts,
  reportFontFamily,
} from '../report-fonts.js';
import { template, data, context } from './fixture.js';

/**
 * ADR 0318 (spike V1, condition A5) — the report embeds **every** font it uses. Only then
 * is it suitable as the visual part of a ZUGFeRD invoice (PDF/A-3, ISO 19005-3 6.2.11.4.1).
 *
 * The fixture is rendered with all 16 block types — bold, italic, header and footer, charts,
 * watermark. A block that picks a font of its own (a standard font such as Helvetica
 * or Courier is only named) would show up here, not only at veraPDF in CI.
 */

const fontPath = (file: string) => fileURLToPath(new URL(`../../fonts/${file}`, import.meta.url));

async function renderFixture(): Promise<string> {
  const element = createElement(ReportDocument, {
    template,
    data,
    context,
    locale: 'de',
  }) as unknown as Parameters<typeof renderToBuffer>[0];
  return (await renderToBuffer(element)).toString('latin1');
}

describe('Berichtsschrift', () => {
  it('fällt ohne Registrierung auf Helvetica zurück, statt zu scheitern', () => {
    expect(reportFontFamily()).toBe('Helvetica');
  });

  it('bettet nach der Registrierung alle Schriften ein — keine Standardschrift bleibt', async () => {
    registerReportFonts({
      regular: fontPath(REPORT_FONT_FILES.regular),
      bold: fontPath(REPORT_FONT_FILES.bold),
      italic: fontPath(REPORT_FONT_FILES.italic),
      boldItalic: fontPath(REPORT_FONT_FILES.boldItalic),
    });
    expect(reportFontFamily()).toBe(REPORT_FONT_FAMILY);

    const pdf = await renderFixture();
    const fonts = [...pdf.matchAll(/\/BaseFont \/([^\s/>]+)/g)].map((m) => m[1]!);
    // Subsets are called `ABCDEF+LiberationSans-Bold`; standard fonts just `Helvetica`.
    const names = new Set(fonts.map((f) => f.replace(/^[A-Z]{6}\+/, '')));
    // The fixture sets bold and italic, but never both at once — hence three of the four styles.
    expect([...names].sort()).toEqual([
      'LiberationSans',
      'LiberationSans-Bold',
      'LiberationSans-Italic',
    ]);
    // Every font descriptor carries its program (TrueType → FontFile2).
    const descriptors = pdf.match(/\/Type \/FontDescriptor/g)?.length ?? 0;
    const programs = pdf.match(/\/FontFile2 /g)?.length ?? 0;
    expect(descriptors).toBeGreaterThan(0);
    expect(programs).toBe(descriptors);
  }, 60000);

  it('mehrzeiliger Text zieht keine Standardschrift nach (ADR 0321)', async () => {
    // Found while building the template "Rechnungen (Handwerk)": the report font has no glyph for
    // `\n`, react-pdf took Helvetica — a multi-line address was enough, and the report was no
    // longer suitable as a ZUGFeRD visual part. Runs after the registration above (same process).
    const zeilen = 'Familie Krüger\nAm Lindenhof 3\n\n30559 Hannover';
    const element = createElement(ReportDocument, {
      template: {
        page: {
          size: 'A4',
          orientation: 'portrait',
          margin: { top: 40, right: 40, bottom: 40, left: 40 },
        },
        blocks: [
          {
            id: 't',
            type: 'text',
            content: zeilen,
            fontSize: 10,
            color: '#111827',
            align: 'left',
            bold: false,
            italic: false,
          },
          {
            id: 'h',
            type: 'heading',
            level: 2,
            content: 'Rechnung\nR-1',
            color: '#111827',
            align: 'left',
          },
          {
            id: 'k',
            type: 'keyValue',
            fontSize: 9,
            color: '#111827',
            labelWidth: 100,
            rows: [{ label: 'An', value: zeilen }],
          },
          {
            id: 'tab',
            type: 'table',
            sourceKey: 'zeilen',
            fontSize: 9,
            striped: false,
            showSummary: false,
            columns: [
              { field: 'text', header: 'Leistung', align: 'left', format: 'text', summary: 'none' },
            ],
          },
        ],
      },
      data: { zeilen: [{ text: 'Firstziegel\nneu gesetzt' }] },
      context,
      locale: 'de',
    } as never) as unknown as Parameters<typeof renderToBuffer>[0];
    const pdf = (await renderToBuffer(element)).toString('latin1');
    const names = new Set(
      [...pdf.matchAll(/\/BaseFont \/([^\s/>]+)/g)].map((m) => m[1]!.replace(/^[A-Z]{6}\+/, ''))
    );
    expect([...names].sort()).toEqual(['LiberationSans', 'LiberationSans-Bold']);
  }, 60000);
});
