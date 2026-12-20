/**
 * Detection of personal-data patterns — the TypeScript port of Core's `app/gateway/pii.py`
 * (Core ADR-040, Apps ADR 0186).
 *
 * **The shared test file is binding**: `shared/pii/erkennung-testfaelle.json` at the suite
 * root: Core and this port run against the same cases (guard
 * `__tests__/pii-erkennung.test.ts`). Two detections without a shared check would drift apart
 * (spike V5) — whoever changes a rule here changes the case there first, then Core, then this file.
 *
 * The rules are carried over from Python line by line and keep its structure (one finder per
 * type, precedence on overlap in the order of `PII_TYPES`). Porting rules from
 * `shared/pii/README.md`: digits always `[0-9]`, Python's `\w` becomes `[\p{L}\p{N}_]` with flag `u`
 * (JS knows `\w` only as ASCII — `info@müller.de` would otherwise not be an address).
 *
 * Deterministic, without dependencies, without I/O — runs on the server (measuring mode at
 * `llm-client.ts`) and, if needed, in the browser. Returns matches, stores nothing.
 */

/** All types **in precedence order** — identical to Core `PII_TYPES` and the test file. */
export const PII_TYPES = ['email', 'iban', 'credit_card', 'ipv6', 'ipv4', 'phone'] as const;
export type PiiType = (typeof PII_TYPES)[number];

export interface PiiMatch {
  start: number;
  end: number;
  type: PiiType;
}

type Span = readonly [number, number];

/** Python's `\w` (Unicode) as character-class content — use only inside `[…]` with flag `u`. */
const W = '\\p{L}\\p{N}_';

/** All matches of a global pattern — like Python's `finditer` (none of the patterns matches empty). */
function alle(re: RegExp, text: string): RegExpExecArray[] {
  re.lastIndex = 0;
  const out: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m);
  return out;
}

// --- Email -------------------------------------------------------------------------------------
// Unicode letters in local part and domain; the ending is a pure sequence of letters
// (Python's `[^\W0-9_]` = word characters without ASCII digits and underscore).
const EMAIL = new RegExp(
  `(?<![${W}.%+-])[${W}.%+-]+@(?:[${W}-]+\\.)+(?:(?![0-9_])[${W}]){2,}(?![${W}-])`,
  'gu'
);
// File names with `@` (`logo@2x.png`) are not addresses — only endings that are not a TLD.
// prettier-ignore
const FILE_ENDINGS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'tif', 'tiff', 'heic',
  'pdf', 'txt', 'csv', 'json', 'xml', 'html', 'htm', 'log',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods',
]);

function emailSpans(text: string): Span[] {
  const out: Span[] = [];
  for (const m of alle(EMAIL, text)) {
    const value = m[0];
    const tld = value.slice(value.lastIndexOf('.') + 1).toLowerCase();
    if (!FILE_ENDINGS.has(tld)) out.push([m.index, m.index + value.length]);
  }
  return out;
}

// --- IBAN --------------------------------------------------------------------------------------
// Greedy, then shortened to the **length of the country** (SWIFT IBAN registry) before the checksum
// computes — otherwise an IBAN followed by an uppercase word or a second IBAN would fail.
const IBAN = /(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}(?:[ ]?[A-Z0-9]){11,30}(?![A-Za-z0-9])/g;
// prettier-ignore
const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22,
  BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28,
  EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23,
  GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26,
  IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18,
  NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24,
  SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24,
  TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

/** Checksum mod 97 (ISO 13616), computed digit by digit — the number would have up to 68 digits. */
function ibanOk(value: string): boolean {
  const s = value.replaceAll(' ', '').toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    let ziffern: string;
    if (code >= 48 && code <= 57) ziffern = ch;
    else if (code >= 65 && code <= 90) ziffern = String(code - 55);
    else return false;
    for (const z of ziffern) rest = (rest * 10 + (z.charCodeAt(0) - 48)) % 97;
  }
  return rest === 1;
}

/**
 * Length of the IBAN part in the candidate (characters incl. spaces) or `null`. Known country:
 * exactly as many characters as the country prescribes, followed by a space or the end; unknown
 * country: the whole candidate.
 */
function ibanEnd(raw: string): number | null {
  const want = IBAN_LENGTHS[raw.slice(0, 2)];
  if (want === undefined) return raw.length;
  let count = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== ' ') {
      count += 1;
      if (count === want) {
        const end = i + 1;
        return end === raw.length || raw[end] === ' ' ? end : null;
      }
    }
  }
  return null;
}

function ibanSpans(text: string): Span[] {
  const out: Span[] = [];
  IBAN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IBAN.exec(text)) !== null) {
    const end = ibanEnd(m[0]);
    if (end !== null && ibanOk(m[0].slice(0, end))) {
      out.push([m.index, m.index + end]);
      // Continue directly after the IBAN: the cut-off remainder can be the next one.
      IBAN.lastIndex = m.index + end;
    }
  }
  return out;
}

// --- Credit card -------------------------------------------------------------------------------
// In one piece (13–19 digits) or **uniformly** grouped (backreference `\1` or `\2`):
// 4-4-4-4 (+ up to three), 4-6-5 (Amex), 4-6-4 (Diners). Timestamps `20260905-020000` are excluded.
const CARD = new RegExp(
  `(?<![${W}-])(?:` +
    '[0-9]{13,19}' +
    '|[0-9]{4}([ -])[0-9]{4}\\1[0-9]{4}\\1[0-9]{4}(?:\\1[0-9]{1,3})?' +
    '|[0-9]{4}([ -])[0-9]{6}\\2[0-9]{4,5}' +
    `)(?![${W}-])`,
  'gu'
);

function luhnOk(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let total = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  }
  return total % 10 === 0;
}

/** Industry identifier (ISO/IEC 7812): 3–6 or 2221–2720 — years `20…` are not a network. */
function cardNetworkOk(digits: string): boolean {
  const first = digits[0] ?? '';
  if ('3456'.includes(first) && first !== '') return true;
  const vier = Number(digits.slice(0, 4));
  return first === '2' && vier >= 2221 && vier <= 2720;
}

function cardOk(value: string): boolean {
  const digits = value.replace(/[^0-9]/g, '');
  return cardNetworkOk(digits) && luhnOk(digits);
}

function cardSpans(text: string): Span[] {
  const out: Span[] = [];
  for (const m of alle(CARD, text)) {
    const value = m[0];
    if (cardOk(value)) {
      out.push([m.index, m.index + value.length]);
    } else if (m[1] && value.length > 19 && cardOk(value.slice(0, 19))) {
      // "4111 1111 1111 1111 12 Monate": the short number after it is not a fifth group.
      out.push([m.index, m.index + 19]);
    }
  }
  return out;
}

// --- IPv4 --------------------------------------------------------------------------------------
// Four octets 0–255, not part of a longer run of dots (`1.2.3.4.5`, `v1.2.3.4`).
const IPV4 = new RegExp(`(?<![${W}.])[0-9]{1,3}(?:\\.[0-9]{1,3}){3}(?![${W}]|\\.[0-9])`, 'gu');

function ipv4Ok(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((p) => /^[0-9]{1,3}$/.test(p) && Number(p) <= 255);
}

function ipv4Spans(text: string): Span[] {
  return alle(IPV4, text)
    .filter((m) => ipv4Ok(m[0]))
    .map((m): Span => [m.index, m.index + m[0].length]);
}

// --- IPv6 --------------------------------------------------------------------------------------
// Candidate of hex digits, `:` and `.`; it is decided by the text form from RFC 4291.
const IPV6 = new RegExp(`(?<![${W}:.])[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*(?![${W}:.])`, 'gu');
const HEX_GROUP = /^[0-9A-Fa-f]{1,4}$/;

/** RFC 4291 text form with **at least three groups** (an IPv4 tail counts as two). */
function ipv6Ok(value: string): boolean {
  let s = value;
  if (s.includes('.')) {
    const cut = s.lastIndexOf(':');
    if (!ipv4Ok(s.slice(cut + 1))) return false;
    s = `${s.slice(0, cut)}:0:0`;
  }
  const doppel = s.split('::').length - 1;
  if (s.includes(':::') || doppel > 1) return false;
  let parts: string[];
  if (doppel === 1) {
    const [left = '', right = ''] = s.split('::');
    parts = [...(left ? left.split(':') : []), ...(right ? right.split(':') : [])];
    if (parts.length > 7) return false;
  } else {
    parts = s.split(':');
    if (parts.length !== 8) return false;
  }
  return parts.length >= 3 && parts.every((p) => HEX_GROUP.test(p));
}

function ipv6Spans(text: string): Span[] {
  const out: Span[] = [];
  for (const m of alle(IPV6, text)) {
    const value = m[0].replace(/\.+$/, ''); // End of sentence: “… 2001:db8::1.”
    if ((value.match(/:/g)?.length ?? 0) >= 2 && ipv6Ok(value)) {
      out.push([m.index, m.index + value.length]);
    }
  }
  return out;
}

// --- Phone -------------------------------------------------------------------------------------
// Begins with `+`, `00` or `0`, not in the middle of a token; the dot is not a separator;
// date forms are never a number; international 8–15 digits, national 7–14 with the 0; before `-`
// with letters after it no number ends, and after `/` none begins with 0.
// A sequence that is invalid as a whole is split before every area-code group, and of every piece
// the longest valid start at a group boundary counts (Core ADR-040).
const PHONE = new RegExp(
  `(?<![${W}+/-])(?<![0-9][.,:])` +
    '(?:' +
    // International: +49 / 0049, optionally a first group (also with `(0)` or a mistaken 0).
    '(?:\\+|00)[1-9][0-9]*' +
    '(?:(?:[ ]?\\(0\\)[ ]?|[ ]?[/-][ ]?|[ ])\\(?0?[1-9][0-9]*\\)?)?' +
    // National: 030 …, (030) …
    '|\\(?0[1-9][0-9]*\\)?' +
    ')' +
    '(?:(?:[ ]?/[ ]?|[ ]-[ ]|[ ])\\(?[0-9]+\\)?|-[0-9]+)*' +
    // A hyphen followed by a word character belongs to an identifier (UUID `04971078-a7aa-…`).
    `(?![${W}]|[.,:/-][0-9]|-[${W}])`,
  'gu'
);
const DATE_SHAPE =
  /^(?:[0-9]{1,2}([/-])[0-9]{1,2}\1[0-9]{2,4}|[0-9]{4}([/-])[0-9]{1,2}\2[0-9]{1,2})$/;
// Seams of numbers that ran together: space/slash before a 0-group with
// at least three digits (an area code), e.g. "030 1234567 / 030 1234568".
const PHONE_SPLIT = /[ ]?\/[ ]?(?=\(?0[0-9]{2})|[ ](?=\(?0[0-9]{2})/g;
// After a slash no phone number begins with 0 (the subscriber number never does): a second number
// begins there — `ADR 0147/0148` is not a number, even if the digit count fit. Measurement week 2026-10.
const PHONE_SLASH_ZERO = /[ ]?\/[ ]?\(?0[0-9]{2}/;
const PHONE_GROUP_END = /[0-9]\)?(?=[ /-]|$)/g;

function phoneOk(value: string): boolean {
  if (DATE_SHAPE.test(value)) return false;
  const digits = value.replaceAll('(0)', '').replace(/[^0-9]/g, '');
  if (value.startsWith('+')) return digits.length >= 8 && digits.length <= 15;
  if (value.startsWith('00')) return digits.length - 2 >= 8 && digits.length - 2 <= 15;
  return digits.length >= 7 && digits.length <= 14;
}

/** No valid number has more digits (`00` + 15 per E.164). */
const PHONE_MAX_DIGITS = 17;

/**
 * The piece itself or its longest valid start at a group boundary.
 *
 * Differs in the **way**, not in the result, from Core (`_phone_prefix` checks every start from behind):
 * the digit count of a start grows with every group (a `(0)` never lies above a
 * group boundary), and more than 17 digits are never valid — so only the starts up to that point are
 * checked, from the front, and the last valid one wins. From behind that would be quadratic: a sequence
 * like "0171 12 12 12 …" with 3,000 groups held the server for 5 s (measured, ADR 0186).
 */
function phonePrefix(text: string, start: number, end: number): Span | null {
  const piece = text.slice(start, end);
  let best: Span | null = null;
  PHONE_GROUP_END.lastIndex = 0;
  let g: RegExpExecArray | null;
  while ((g = PHONE_GROUP_END.exec(piece)) !== null) {
    const anfang = piece.slice(0, g.index + g[0].length);
    if (anfang.replaceAll('(0)', '').replace(/[^0-9]/g, '').length > PHONE_MAX_DIGITS) break;
    if (phoneOk(anfang)) best = [start, start + anfang.length];
  }
  return best;
}

function phoneSpans(text: string): Span[] {
  const out: Span[] = [];
  for (const m of alle(PHONE, text)) {
    const value = m[0];
    const mStart = m.index;
    const mEnd = mStart + value.length;
    if (phoneOk(value) && !PHONE_SLASH_ZERO.test(value)) {
      out.push([mStart, mEnd]);
      continue;
    }
    let cursor = mStart;
    for (const cut of [...alle(PHONE_SPLIT, value), null]) {
      const stop = cut ? mStart + cut.index : mEnd;
      if (stop > cursor) {
        const span = phonePrefix(text, cursor, stop);
        if (span) out.push(span);
      }
      if (cut) cursor = mStart + cut.index + cut[0].length;
    }
  }
  return out;
}

const FINDERS: Record<PiiType, (text: string) => Span[]> = {
  email: emailSpans,
  iban: ibanSpans,
  credit_card: cardSpans,
  ipv6: ipv6Spans,
  ipv4: ipv4Spans,
  phone: phoneSpans,
};

/**
 * Does `span` overlap one of the allocated ranges? `taken` is sorted by start and itself
 * overlap-free, hence also sorted by end — a binary search suffices. Core compares against
 * every one (quadratic in the number of matches); with thousands of matches in a build-agent
 * context that would be noticeable here.
 */
function overlaps(span: Span, taken: Span[]): boolean {
  let lo = 0;
  let hi = taken.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((taken[mid] as Span)[1] <= span[0]) lo = mid + 1;
    else hi = mid;
  }
  const kandidat = taken[lo];
  return kandidat !== undefined && kandidat[0] < span[1];
}

function vergeben(span: Span, taken: Span[]): void {
  let lo = 0;
  let hi = taken.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((taken[mid] as Span)[0] < span[0]) lo = mid + 1;
    else hi = mid;
  }
  taken.splice(lo, 0, span);
}

/**
 * Matches of the requested types, without overlap. Precedence = order of `PII_TYPES`
 * (most specific first): a later match that overlaps an earlier one is dropped — an IBAN
 * is not additionally counted as a phone number. Sorted by position.
 */
export function detectPii(text: string, types: readonly PiiType[] = PII_TYPES): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const taken: Span[] = [];
  for (const type of PII_TYPES) {
    if (!types.includes(type)) continue;
    for (const span of FINDERS[type](text)) {
      if (overlaps(span, taken)) continue;
      matches.push({ start: span[0], end: span[1], type });
      vergeben(span, taken);
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

export function isPiiType(value: string): value is PiiType {
  return (PII_TYPES as readonly string[]).includes(value);
}
