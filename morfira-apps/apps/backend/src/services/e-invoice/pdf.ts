import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  decodePDFRawStream,
} from 'pdf-lib';

import type { EInvoiceIssue } from './precheck.js';

/**
 * The PDF of a ZUGFeRD invoice (ADR 0318): check the visual part beforehand and read the embedded XML
 * back out.
 *
 * **Why a pre-check, although PDF/A is only checked by the CI with veraPDF:** the CI checks
 * the report that the suite itself sets — that one is deterministic. But an uploaded PDF can also
 * come as the visual part. Its most common PDF/A error is the one the old report
 * also failed on: a font that is only named, not embedded (ISO 19005-3 6.2.11.4.1). The
 * library does not embed fonts afterwards; it silently turned that into a "PDF/A-3" that is none.
 * This check catches exactly that, not veraPDF in miniature.
 *
 * **Why the XML is read from the finished PDF:** what is to be checked is what the recipient
 * gets — not a second, separately generated XML that only looks like it.
 */

const FONT_FILE_KEYS = ['FontFile', 'FontFile2', 'FontFile3'].map((k) => PDFName.of(k));

function fontName(font: PDFDict): string {
  return String(font.get(PDFName.of('BaseFont')) ?? '(unnamed)').replace(/^\//, '');
}

function isEmbedded(font: PDFDict): boolean {
  const descriptor = font.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
  return descriptor !== undefined && FONT_FILE_KEYS.some((k) => descriptor.has(k));
}

/** Names of all fonts whose program is not in the PDF (standard 14 like Helvetica). */
export function fontsNotEmbedded(doc: PDFDocument): string[] {
  const missing = new Set<string>();
  const check = (font: PDFDict) => {
    const subtype = font.get(PDFName.of('Subtype'));
    // Type3 draws its glyphs itself; Type0 is only the wrapper — the descendant counts.
    if (subtype === PDFName.of('Type3')) return;
    if (subtype === PDFName.of('Type0')) {
      const descendants = font.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
      for (let i = 0; i < (descendants?.size() ?? 0); i++) {
        const d = descendants!.lookupMaybe(i, PDFDict);
        if (d && !isEmbedded(d)) missing.add(fontName(d));
      }
      return;
    }
    if (!isEmbedded(font)) missing.add(fontName(font));
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Font')) check(obj);
  }
  return [...missing].sort();
}

function pdfIssue(rule: string, message: string): EInvoiceIssue {
  return { level: 'error', rule, bt: [], message, source: 'precheck' };
}

/**
 * Is the PDF fit as a visual part? Errors here are **not releasable** — like a schema error: an
 * invoice that calls itself PDF/A-3 and is not should not go out.
 */
export async function inspectVisualPdf(bytes: Uint8Array, label: string): Promise<EInvoiceIssue[]> {
  if (Buffer.from(bytes.subarray(0, 1024)).indexOf('%PDF-') < 0) {
    return [pdfIssue('MORFIRA-PDF-INVALID', `the visual part '${label}' is not a PDF`)];
  }
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    // pdf-lib is compiled to ES5: `instanceof EncryptedPDFError` never matches there — the message does.
    if (err instanceof EncryptedPDFError || /is encrypted/.test(String((err as Error)?.message))) {
      return [
        pdfIssue(
          'MORFIRA-PDF-ENCRYPTED',
          `the visual part '${label}' is encrypted — PDF/A forbids encryption`
        ),
      ];
    }
    return [
      pdfIssue(
        'MORFIRA-PDF-INVALID',
        `the visual part '${label}' cannot be read: ${String((err as Error)?.message ?? err).slice(0, 200)}`
      ),
    ];
  }
  const missing = fontsNotEmbedded(doc);
  if (missing.length) {
    return [
      pdfIssue(
        'PDFA-6.2.11.4.1',
        `the visual part '${label}' uses fonts that are not embedded (${missing.join(', ')}) — PDF/A needs every font embedded; render it with render_report, whose report font is embedded`
      ),
    ];
  }
  return [];
}

function decodeName(value: unknown): string | undefined {
  return value instanceof PDFString || value instanceof PDFHexString
    ? value.decodeText()
    : undefined;
}

/** All embedded files (name tree `EmbeddedFiles`, also with `Kids`), name → content. */
export function embeddedFiles(doc: PDFDocument): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (node: PDFDict | undefined, depth: number) => {
    if (!node || depth > 16) return;
    const names = node.lookupMaybe(PDFName.of('Names'), PDFArray);
    for (let i = 0; i + 1 < (names?.size() ?? 0); i += 2) {
      const spec = names!.lookupMaybe(i + 1, PDFDict);
      const name =
        decodeName(spec?.lookup(PDFName.of('UF'))) ??
        decodeName(spec?.lookup(PDFName.of('F'))) ??
        decodeName(names!.lookup(i));
      const stream = spec?.lookupMaybe(PDFName.of('EF'), PDFDict)?.lookup(PDFName.of('F'));
      if (name && stream instanceof PDFRawStream) {
        out.set(name, Buffer.from(decodePDFRawStream(stream).decode()));
      }
    }
    const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
    for (let i = 0; i < (kids?.size() ?? 0); i++) walk(kids!.lookupMaybe(i, PDFDict), depth + 1);
  };
  const tree = doc.catalog
    .lookupMaybe(PDFName.of('Names'), PDFDict)
    ?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  walk(tree, 0);
  return out;
}

export async function extractEmbeddedFile(
  pdf: Uint8Array,
  filename: string
): Promise<Buffer | undefined> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  return embeddedFiles(doc).get(filename);
}
