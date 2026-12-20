/**
 * Bring a chosen file into the form the import endpoint expects.
 *
 * The endpoint takes the content as a **string** — text formats verbatim, binary formats
 * base64-encoded (convention `FileParser.binary`, ADR 0051). Until now the admin had only one
 * text field to paste into: CSV worked after a fashion, xlsx not at all, because nobody pastes base64 by hand.
 *
 * The size limit is not harassment but the truth about the transport path: the
 * Express JSON parser takes 1 MB (`express.json({ limit: '1mb' })`), and base64 inflates a file by
 * a third. Without a check you would get a bare 413 from the middleware — the UI
 * prefers to say beforehand what is going on.
 */

/** Payload limit of the JSON parser, with room for the request's other fields. */
export const MAX_IMPORT_PAYLOAD_BYTES = 900 * 1024;

export interface FileContentResult {
  content: string;
  /** Bytes that actually go over the wire — the number the limit hangs on. */
  payloadBytes: number;
}

/** ArrayBuffer → base64, in chunks (a `String.fromCharCode(...bytes)` over everything blows the stack). */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Character sets that occur in practice with text files.
 *
 * `File.text()` **always** decodes as UTF-8. A CSV exported from Excel on Windows, however,
 * is usually `windows-1252` — there “Müller” became “M�ller”, and silently so:
 * the import succeeded, the data was broken. That is why the file is read as bytes and deliberately
 * decoded.
 */
export const TEXT_ENCODINGS = ['auto', 'utf-8', 'windows-1252', 'iso-8859-15'] as const;
export type TextEncoding = (typeof TEXT_ENCODINGS)[number];

/**
 * Bytes → text. `auto` means: try as UTF-8 (strict, `fatal`) and on an invalid
 * sequence fall back to `windows-1252` — the assumption that is practically always right for
 * European spreadsheet exports. Guesses only where nothing else is known: a UTF-8 BOM is proof enough.
 */
export function decodeText(buffer: ArrayBuffer, encoding: TextEncoding): string {
  const bytes = new Uint8Array(buffer);
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

  if (encoding !== 'auto') return new TextDecoder(encoding).decode(bytes);
  if (hasBom) return new TextDecoder('utf-8').decode(bytes);

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export async function readFileContent(
  file: File,
  binary: boolean,
  encoding: TextEncoding = 'auto'
): Promise<FileContentResult> {
  const buffer = await file.arrayBuffer();
  const content = binary ? toBase64(buffer) : decodeText(buffer, encoding);
  return { content, payloadBytes: new Blob([content]).size };
}

/** Format suggestion from the file extension — guessed, not enforced: the user can change it. */
export function guessFormat(filename: string, available: string[]): string | undefined {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const byExtension: Record<string, string> = {
    csv: 'csv',
    tsv: 'csv',
    txt: 'csv',
    json: 'json',
    xlsx: 'xlsx',
    xls: 'xlsx',
  };
  const guess = byExtension[ext];
  return guess !== undefined && available.includes(guess) ? guess : undefined;
}

/** Bytes human-readable — for the message when a file does not fit through the wire. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
