import { Font } from '@react-pdf/renderer';

/**
 * The report's font (ADR 0318, spike V1 condition A5): **Liberation Sans 2.1.5** in all four
 * styles, SIL OFL 1.1 (license in `fonts/` next to the files).
 *
 * **Why no longer Helvetica:** Helvetica is one of the 14 standard fonts that a PDF only
 * names instead of embedding. PDF/A requires every font to be embedded (ISO 19005-3
 * 6.2.11.4.1) — a report in Helvetica can therefore never be the visual part of a ZUGFeRD invoice.
 * Liberation Sans has the advance width of Helvetica (Arial-metric); lines and page breaks stay
 * as they were. Only what the report needs is embedded (subset).
 *
 * **Who registers:** The files are in the package (`fonts/`), but the way to them differs per runtime
 * — a file path in the backend, a URL from the bundler in the browser. That is why every
 * caller calls `registerReportFonts` with its sources, once on load.
 */

export const REPORT_FONT_FAMILY = 'Liberation Sans';

/** The four styles and their files in `@morfira/report-renderer/fonts/`. */
export const REPORT_FONT_FILES = {
  regular: 'LiberationSans-Regular.ttf',
  bold: 'LiberationSans-Bold.ttf',
  italic: 'LiberationSans-Italic.ttf',
  boldItalic: 'LiberationSans-BoldItalic.ttf',
} as const;

export type ReportFontCut = keyof typeof REPORT_FONT_FILES;

let registered = false;

/** Registers the report font with react-pdf. A second call changes nothing. */
export function registerReportFonts(src: Record<ReportFontCut, string>): void {
  if (registered) return;
  Font.register({
    family: REPORT_FONT_FAMILY,
    fonts: [
      { src: src.regular },
      { src: src.bold, fontWeight: 'bold' },
      { src: src.italic, fontStyle: 'italic' },
      { src: src.boldItalic, fontWeight: 'bold', fontStyle: 'italic' },
    ],
  });
  registered = true;
}

/**
 * The font with which `ReportDocument` typesets. Without registration it stays Helvetica — a report
 * should not fail because of a missing font. As a ZUGFeRD visual part it stands out anyway:
 * `e_invoice` checks every font for embedding and rejects it.
 */
export function reportFontFamily(): string {
  return registered ? REPORT_FONT_FAMILY : 'Helvetica';
}
