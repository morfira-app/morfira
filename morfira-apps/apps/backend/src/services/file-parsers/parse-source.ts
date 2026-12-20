import type { SeedRecord } from '../records/record-store.js';
// Path access lives one level up without dependencies; it is only passed through here so that the
// existing imports of the file handlers stay unchanged.
export { readVarPath } from '../var-path.js';
import { getFileParser } from './registry.js';
import { FileParseError, type FileParserOptions } from './types.js';
// The parsers register themselves via side effect. This file brings them in itself instead of relying on
// a caller that happens to also import `service.js` — a registry that is empty depending on the
// import path reports "unknown file format" for a shipped format.
import './parsers/csv.js';
import './parsers/json.js';
import './parsers/xlsx.js';

/**
 * The **one** place that knows in what shape file content travels through a flow.
 *
 * The occasion is a break point that made the most obvious flow impossible: `load_resource`
 * stores `{ base64, mimeType, filename }` in the variables, the file parser seam expects a
 * **string** — text for text formats, base64 for binary formats (`FileParser.binary`). Whoever
 * wanted to read an Excel workbook that arrived by e-mail got "is not a string of file text" and had
 * to slip in an undocumented `set_variable` with `${vars.doc.base64}`. This conversion does not
 * belong in every step handler but here: the handler says **where** the content comes from,
 * this file decides **how** the parser wants to see it.
 */

/** Where the content comes from: already as a string, or as raw bytes. */
export type ParseSource = { kind: 'text'; text: string } | { kind: 'bytes'; bytes: Buffer };

/**
 * A variable value as a parse source — `null` if it is not one.
 *
 * Two shapes are valid: a string (then the parser convention applies: text format =
 * plain text, binary format = base64) and the object from `load_resource`/`http_request`
 * (`{ base64: … }`). Anything else is a configuration error and is named by the caller.
 */
export function parseSourceFromValue(value: unknown): ParseSource | null {
  if (typeof value === 'string') return { kind: 'text', text: value };
  if (value !== null && typeof value === 'object') {
    const base64 = (value as { base64?: unknown }).base64;
    if (typeof base64 === 'string') {
      return { kind: 'bytes', bytes: Buffer.from(base64, 'base64') };
    }
  }
  return null;
}

/**
 * Prepare bytes the way the format's parser reads them: base64 for binary formats, UTF-8 text
 * for all others. A string is left untouched — it already follows the convention.
 */
export function toParserInput(format: string, source: ParseSource): string {
  const parser = getFileParser(format);
  if (!parser) {
    throw new FileParseError('bad_structure', `unknown file format: ${format}`, { actual: format });
  }
  if (source.kind === 'text') return source.text;
  return parser.binary === true ? source.bytes.toString('base64') : source.bytes.toString('utf8');
}

/** Content → rows, via the parser registry (rule 15g). Writes nothing. */
export async function parseSourceToRows(
  format: string,
  source: ParseSource,
  options?: FileParserOptions
): Promise<SeedRecord[]> {
  const parser = getFileParser(format);
  if (!parser) {
    throw new FileParseError('bad_structure', `unknown file format: ${format}`, { actual: format });
  }
  return parser.parse(toParserInput(format, source), options);
}

/**
 * The payload of a row for the flow variables.
 *
 * A `SeedRecord` carries an optional key next to the data — right for the record store, but a
 * foreign body for a row array in `${vars.*}`: a downstream `transform` would see a field `data`
 * instead of the columns of the file. Rows therefore travel flat.
 *
 * The key comes back as a field `record_key`: the JSON parser **removes** it from the data if a
 * file brings it along (there it is the natural record key). If only `data` were passed on, it
 * would vanish on the way into the variables — a silent loss of exactly the field by which
 * the counterpart identifies the record.
 */
export function seedRecordsToRows(records: SeedRecord[]): Record<string, unknown>[] {
  return records.map((record) =>
    record.recordKey === undefined
      ? (record.data as Record<string, unknown>)
      : { record_key: record.recordKey, ...record.data }
  );
}
