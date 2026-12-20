import { spawn } from 'node:child_process';

/**
 * Local PDF rasterization for the OCR path (ADR 0033 extension). A pure scan PDF without a text layer
 * is rendered page by page to PNG so that `tesseract.js` can extract text **deterministically and
 * locally** (without a vision LLM) — the robustness of the reference `document-processor` in Morfira.
 * Three building blocks: rasterization via **pdfium-WASM** (`@hyzyla/pdfium`, BSD/Apache, no AGPL, no
 * native build), a **blank-page filter** (share of light pixels per page) and a **repair fallback**
 * via `qpdf` for damaged scanner PDFs. pdfium/pngjs are loaded **lazily** (only when a pure scan is
 * actually rasterized). qpdf is optional: if it is missing from the image, the repair is skipped.
 */

/**
 * Share of light pixels above which a page counts as empty (scanner back sides). Deliberately high
 * (0.985) so that thinly printed or clean white pages are NOT discarded by mistake; in addition a
 * safety net applies in case this would make all pages count as empty (see `rasterizePdf`).
 */
const DEFAULT_BLANK_THRESHOLD = 0.985;
/** Luminance threshold "light/white" (0–255), analogous to `arr >= 245` in the reference project. */
const WHITE_LEVEL = 245;
/** Render resolution. pdfium `scale` = dpi/72; ~200 dpi is sufficient for Tesseract and easy on memory. */
const DEFAULT_DPI = 200;
/** Protection against accidentally huge documents. */
const MAX_PAGES = 100;

export interface RasterizeOptions {
  /** Share of light pixels (0–1) above which a page is skipped (default 0.985). */
  blankThreshold?: number;
  /** Render resolution in DPI (default 200). */
  dpi?: number;
}

/**
 * **Pure** blank-page heuristic: share of "light" pixels (Rec. 601 luminance ≥ `WHITE_LEVEL`) in a
 * BGRA bitmap. 1.0 = completely white. Tested without pdfium.
 */
export function computeWhiteRatio(bgra: Uint8Array): number {
  const pixels = Math.floor(bgra.length / 4);
  if (pixels === 0) return 1;
  let light = 0;
  for (let i = 0; i < bgra.length; i += 4) {
    const b = bgra[i]!;
    const g = bgra[i + 1]!;
    const r = bgra[i + 2]!;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum >= WHITE_LEVEL) light++;
  }
  return light / pixels;
}

/** BGRA (pdfium) → RGBA (pngjs erwartet RGBA); reine Byte-Umsortierung. */
function bgraToRgba(bgra: Uint8Array): Buffer {
  const rgba = Buffer.allocUnsafe(bgra.length);
  for (let i = 0; i < bgra.length; i += 4) {
    rgba[i] = bgra[i + 2]!; // R
    rgba[i + 1] = bgra[i + 1]!; // G
    rgba[i + 2] = bgra[i]!; // B
    rgba[i + 3] = bgra[i + 3]!; // A
  }
  return rgba;
}

/**
 * Best-effort repair of a damaged PDF via `qpdf` (stdin→stdout, no shell, injection-safe).
 * `--warning-exit-0` treats warnings (rc 3) as success. Returns the repaired bytes or `null` if qpdf
 * is missing (ENOENT) or the PDF is structurally beyond saving.
 */
function repairWithQpdf(bytes: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let proc;
    try {
      proc = spawn('qpdf', ['--object-streams=disable', '--warning-exit-0', '-', '-']);
    } catch {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let failed = false;
    proc.on('error', (err) => {
      failed = true;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') console.warn('pdf-raster: qpdf not available — skipping repair fallback');
      else console.warn(`pdf-raster: qpdf spawn failed: ${err.message}`);
      resolve(null);
    });
    proc.stdout.on('data', (d: Buffer) => chunks.push(d));
    proc.on('close', (code) => {
      if (failed) return;
      resolve((code === 0 || code === 3) && chunks.length > 0 ? Buffer.concat(chunks) : null);
    });
    proc.stdin.on('error', () => undefined); // ignore EPIPE when qpdf aborts early
    proc.stdin.end(bytes);
  });
}

/**
 * Renders a (scan) PDF to one PNG page per **non-empty** page. If pdfium cannot open the PDF
 * (damaged), it is repaired once with `qpdf` and tried again. Throws if that fails too.
 */
export async function rasterizePdf(bytes: Buffer, opts: RasterizeOptions = {}): Promise<Buffer[]> {
  const blankThreshold = opts.blankThreshold ?? DEFAULT_BLANK_THRESHOLD;
  const scale = (opts.dpi ?? DEFAULT_DPI) / 72;
  const { PDFiumLibrary } = await import('@hyzyla/pdfium');
  const { PNG } = await import('pngjs');

  const library = await PDFiumLibrary.init();
  try {
    let doc;
    try {
      doc = await library.loadDocument(new Uint8Array(bytes));
    } catch (err) {
      const repaired = await repairWithQpdf(bytes);
      if (!repaired) throw err;
      doc = await library.loadDocument(new Uint8Array(repaired));
    }
    try {
      const all: Buffer[] = [];
      const kept: Buffer[] = [];
      let index = 0;
      for (const page of doc.pages()) {
        if (index++ >= MAX_PAGES) break;
        const rendered = await page.render({ render: 'bitmap', scale, colorSpace: 'BGRA' });
        const png = new PNG({ width: rendered.width, height: rendered.height });
        png.data = bgraToRgba(rendered.data);
        const buf = PNG.sync.write(png);
        all.push(buf);
        if (computeWhiteRatio(rendered.data) < blankThreshold) kept.push(buf); // not empty
      }
      // Safety net (as in the reference project): if ALL pages would count as empty, the blank filter
      // is discarded and all pages are delivered after all — no total loss through a threshold that is
      // too strict (e.g. with sparsely printed or clean white scans).
      return kept.length > 0 ? kept : all;
    } finally {
      doc.destroy();
    }
  } finally {
    library.destroy();
  }
}
