import { inflateRawSync } from 'node:zlib';

import { FileParseError } from './types.js';

/**
 * Limit on the **unpacked** size of a ZIP container (XLSX) before exceljs opens it (ADR 0176).
 *
 * An XLSX file is a ZIP archive, and exceljs unpacks every entry fully into
 * memory (`JSZip.loadAsync` → `entry.async('string')`). Deflate achieves ratios around 1000:1:
 * an attachment of one megabyte — via the mail inbox, the import or a workflow — thus
 * becomes a gigabyte in the single Node process that all users share.
 *
 * **What counts is what actually comes out, not what the archive claims.** The size entry
 * in the central directory is written by the creator; a bomb lies there. Every entry is therefore
 * trial-unpacked with `maxOutputLength` — Node aborts as soon as the output exceeds the remaining
 * budget, so memory stays bounded even while checking. That costs a second
 * unpacking; for files that stay within the limit that is milliseconds.
 *
 * Exactly the entries of the central directory are read — the same ones JSZip opens.
 * ZIP64 is rejected: a table that needs it is far above the limit anyway.
 */

/** Sum of the unpacked bytes of all entries. */
export const XLSX_MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
/** Number of entries — an ordinary workbook has a few dozen. */
export const XLSX_MAX_ENTRIES = 10_000;

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const ZIP64_MARKE = 0xffffffff;

function unlesbar(grund: string): FileParseError {
  return new FileParseError('unreadable', `xlsx: ${grund}`);
}

function zuGross(): FileParseError {
  return new FileParseError(
    'too_large',
    `xlsx: the workbook unpacks to more than ${XLSX_MAX_UNCOMPRESSED_BYTES} bytes`,
    { expected: XLSX_MAX_UNCOMPRESSED_BYTES }
  );
}

/** Searches the end-of-central-directory record from the back (at most a comment follows it). */
function findeEocd(buf: Buffer): number {
  const fruehestens = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= fruehestens; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

export function assertZipWithinLimits(
  buf: Buffer,
  limits: { maxUncompressedBytes?: number; maxEntries?: number } = {}
): void {
  const maxBytes = limits.maxUncompressedBytes ?? XLSX_MAX_UNCOMPRESSED_BYTES;
  const maxEntries = limits.maxEntries ?? XLSX_MAX_ENTRIES;

  if (buf.length < 22) throw unlesbar('not a zip archive');
  const eocd = findeEocd(buf);
  if (eocd === -1) throw unlesbar('not a zip archive');

  const eintraege = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (eintraege === 0xffff || cdOffset === ZIP64_MARKE) {
    throw unlesbar('ZIP64 archives are not supported');
  }
  if (eintraege > maxEntries) {
    throw new FileParseError('too_large', `xlsx: the archive has more than ${maxEntries} entries`, {
      expected: maxEntries,
      actual: eintraege,
    });
  }

  let summe = 0;
  let pos = cdOffset;
  for (let n = 0; n < eintraege; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CEN_SIG) {
      throw unlesbar('broken central directory');
    }
    const methode = buf.readUInt16LE(pos + 10);
    const gepackt = buf.readUInt32LE(pos + 20);
    const entpackt = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const kommentarLen = buf.readUInt16LE(pos + 32);
    const lokal = buf.readUInt32LE(pos + 42);
    pos += 46 + nameLen + extraLen + kommentarLen;

    if (gepackt === ZIP64_MARKE || entpackt === ZIP64_MARKE || lokal === ZIP64_MARKE) {
      throw unlesbar('ZIP64 archives are not supported');
    }
    if (lokal + 30 > buf.length || buf.readUInt32LE(lokal) !== LOC_SIG) {
      throw unlesbar('broken local header');
    }
    const start = lokal + 30 + buf.readUInt16LE(lokal + 26) + buf.readUInt16LE(lokal + 28);
    const daten = buf.subarray(start, start + gepackt);
    const rest = maxBytes - summe;

    if (methode === 0) {
      // Stored, not packed: the size is that of the data itself.
      summe += daten.length;
    } else if (methode === 8) {
      try {
        summe += inflateRawSync(daten, { maxOutputLength: Math.max(1, rest) }).length;
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw zuGross();
        throw unlesbar('a zip entry could not be inflated');
      }
    } else {
      // JSZip only handles "stored" and deflate — anything else fails there anyway.
      throw unlesbar(`unsupported zip compression method ${methode}`);
    }
    if (summe > maxBytes) throw zuGross();
  }
}
