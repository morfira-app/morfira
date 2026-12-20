import { existsSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { onlySchemaFields, parseJsonReply, type EnrichScope, type Row } from './data-enrich.js';
import { createChatMessage } from './llm-client.js';
import type { LlmContentBlock } from './providers/types.js';
import { verlangeGanzeAntwort } from './ausgabegrenze.js';

/**
 * Document extraction (ADR 0033) as shared helpers for the **action** and the **workflow** engine
 * (pattern: `data-enrich.ts`). Two paths, one goal — structured data from a scanned document:
 *
 *  - `extractDocumentText` — **OCR engine** (deterministic, no LLM): images via `tesseract.js`,
 *    digital PDFs via the text layer (`pdf-parse`). Lazily imported, so that the heavy modules only
 *    load when a run actually uses them (like `exceljs` in the `excel_export` step).
 *  - `extractDocumentFields` — **vision LLM**: sends the document as an image/PDF block via the
 *    provider-neutral `createChatMessage` path and parses the JSON response. Also reads pure
 *    scan PDFs without a text layer (Anthropic can do PDFs natively).
 *
 * Deliberately **no** code eval: the model delivers JSON, which is parsed defensively here.
 */

const DEFAULT_OCR_LANGUAGES = ['deu', 'eng'];

function isPdf(mimeType: string): boolean {
  return mimeType === 'application/pdf';
}

function isImage(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}

/**
 * **Language data comes along** (release review 2026-12, B9): without `langPath` tesseract.js loads
 * it on the first run from the CDN (jsdelivr) — the first text recognition of every instance went onto the network, and
 * without a network it failed. German and English now ship as packages
 * (`@tesseract.js-data/deu|eng`, version `4.0.0_best_int` like the CDN default) and are placed on first
 * use in a writable directory; tesseract.js also writes its cache there
 * (before: the working directory). Other languages are still loaded from the CDN — the README says so.
 * `TESSERACT_LANG_PATH`/`TESSERACT_CORE_PATH` win (own storage, air gap with more languages).
 */
export const MITGELIEFERTE_OCR_SPRACHEN = ['deu', 'eng'] as const;

const sprachdatenVerzeichnis = join(tmpdir(), 'morfira-tessdata');
const paketAufloesen = createRequire(import.meta.url);

/** Provides the bundled language data; `null` if a requested language is not included. */
export async function mitgelieferteSprachdaten(langs: string[]): Promise<string | null> {
  const dabei = (l: string) => (MITGELIEFERTE_OCR_SPRACHEN as readonly string[]).includes(l);
  if (langs.length === 0 || !langs.every(dabei)) return null;
  await mkdir(sprachdatenVerzeichnis, { recursive: true });
  for (const lang of langs) {
    const ziel = join(sprachdatenVerzeichnis, `${lang}.traineddata.gz`);
    if (existsSync(ziel)) continue;
    const quelle = paketAufloesen.resolve(
      `@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`
    );
    await copyFile(quelle, ziel);
  }
  return sprachdatenVerzeichnis;
}

async function tesseractOptions(
  langs: string[]
): Promise<{ langPath?: string; corePath?: string; cachePath?: string }> {
  const opts: { langPath?: string; corePath?: string; cachePath?: string } = {};
  const langPath = process.env['TESSERACT_LANG_PATH'];
  const corePath = process.env['TESSERACT_CORE_PATH'];
  if (corePath) opts.corePath = corePath;
  if (langPath) {
    opts.langPath = langPath;
    return opts;
  }
  const mitgeliefert = await mitgelieferteSprachdaten(langs);
  if (mitgeliefert) {
    opts.langPath = mitgeliefert;
    opts.cachePath = mitgeliefert;
  }
  return opts;
}

export interface OcrOptions {
  /** Tesseract-Sprachen (z. B. ['deu', 'eng']); Default deu+eng. */
  languages?: string[];
  /** Share of light pixels (0–1) from which a rasterized scan page is skipped as empty (default 0.9). */
  blankThreshold?: number;
}

/** OCR of an image buffer (PNG/JPG/…) via Tesseract. */
async function ocrImageBytes(bytes: Buffer, langs: string): Promise<string> {
  const Tesseract = (await import('tesseract.js')).default;
  const result = await Tesseract.recognize(bytes, langs, await tesseractOptions(langs.split('+')));
  return (result.data.text ?? '').trim();
}

/**
 * Scan → plain text. Digital PDFs via the text layer (`pdf-parse`); a **pure scan PDF** without a
 * text layer is rasterized locally (pdfium) and OCR'd page by page with Tesseract — no error any more
 * and no vision LLM needed (ADR 0033 extension; damaged PDFs are repaired with qpdf, empty
 * pages filtered). Images go directly through Tesseract.
 */
export async function extractDocumentText(
  bytes: Buffer,
  mimeType: string,
  opts: OcrOptions = {}
): Promise<string> {
  const langs = (opts.languages ?? DEFAULT_OCR_LANGUAGES).join('+');
  if (isPdf(mimeType)) {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(bytes) });
    let text: string;
    try {
      const result = await parser.getText();
      text = (result.text ?? '').trim();
    } finally {
      await parser.destroy();
    }
    // pdf-parse inserts a marker “-- N of M --” per page; if real text remains after removing them,
    // it is a digital text layer — otherwise a pure scan (only markers ⇒ rasterize).
    const textLayer = text.replace(/-{2,}\s*\d+\s+of\s+\d+\s*-{2,}/g, '').trim();
    if (textLayer) return textLayer;
    // No text layer → pure scan: rasterize locally + OCR page by page (instead of throwing).
    const { rasterizePdf } = await import('./pdf-raster.js');
    const pages = await rasterizePdf(
      bytes,
      opts.blankThreshold !== undefined ? { blankThreshold: opts.blankThreshold } : {}
    );
    const texts: string[] = [];
    for (const png of pages) texts.push(await ocrImageBytes(png, langs));
    return texts.join('\n\n').trim();
  }
  if (isImage(mimeType)) {
    return ocrImageBytes(bytes, langs);
  }
  throw new Error(`extractDocumentText: unsupported type '${mimeType}' (images and PDF only)`);
}

export interface VisionExtractOptions extends EnrichScope {
  /** Field name → type hint (e.g. { betrag: 'number', faellig_am: 'date' }). */
  schema: Record<string, string>;
  /** Optional, already token-resolved additional instruction to the model. */
  prompt?: string;
  /** Optional: vision model (from Core's registry); empty ⇒ instance-wide default model. */
  model?: string;
}

/**
 * Scan → structured fields via the vision model. Accepts images and PDF; the document travels
 * as a base64 block in the message, the response is parsed as a JSON object (missing values null).
 */
export async function extractDocumentFields(
  bytes: Buffer,
  mimeType: string,
  opts: VisionExtractOptions
): Promise<Row> {
  if (!isImage(mimeType) && !isPdf(mimeType)) {
    throw new Error(`extractDocumentFields: unsupported type '${mimeType}' (images and PDF only)`);
  }
  const base64 = bytes.toString('base64');
  const block: LlmContentBlock = isPdf(mimeType)
    ? { type: 'document', mediaType: mimeType, base64 }
    : { type: 'image', mediaType: mimeType, base64 };

  const fields = Object.entries(opts.schema)
    .map(([k, t]) => `"${k}" (${t})`)
    .join(', ');
  const system =
    'You extract structured fields from a scanned document. ' +
    `Extract exactly these fields: ${fields}. If a value is missing, give null. ` +
    'Copy text values in the language of the document, do not translate them. ' +
    'Answer only with a JSON object with exactly these keys.';
  const userText =
    opts.prompt && opts.prompt.trim().length > 0
      ? opts.prompt
      : 'Extract the requested fields from the attached document.';

  const reply = await createChatMessage(
    {
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: userText }, block] }],
      maxTokens: 2048,
      ...(opts.model ? { model: opts.model } : {}),
    },
    'vision',
    opts.appId !== undefined ? { appId: opts.appId, kind: 'extract' } : { kind: 'extract' }
  );
  // Only the schema's keys: the scan is foreign text and can whisper further ones
  // to the model (ADR 0172).
  // Truncated JSON would silently mean “all fields null” (ADR 0496).
  return onlySchemaFields(
    parseJsonReply(verlangeGanzeAntwort(reply, 'ai_vision_extract', 2048)),
    opts.schema
  );
}
