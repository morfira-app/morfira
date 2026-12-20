import { createRequire } from 'node:module';
import {
  REPORT_FONT_FILES,
  registerReportFonts,
  type ReportFontCut,
} from '@morfira/report-renderer';

/**
 * Where the font lives in the backend (ADR 0318): in the package `@morfira/report-renderer` under `fonts/`,
 * one copy for report, `pdf_export` and browser preview. Resolved via the package export
 * `./fonts/*` — the same path in `src/`, in the tests and in the image, where `pnpm deploy` puts the package
 * including `fonts/` into `node_modules`.
 */
const require = createRequire(import.meta.url);

export function reportFontPath(cut: ReportFontCut): string {
  return require.resolve(`@morfira/report-renderer/fonts/${REPORT_FONT_FILES[cut]}`);
}

/** Registers the four faces for `renderToBuffer`; the first report of the process calls it. */
export function registerServerReportFonts(): void {
  registerReportFonts({
    regular: reportFontPath('regular'),
    bold: reportFontPath('bold'),
    italic: reportFontPath('italic'),
    boldItalic: reportFontPath('boldItalic'),
  });
}
