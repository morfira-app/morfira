/**
 * Prepare text for reading aloud (ADR 0575, spike V10) — pure, without input and output.
 *
 * Two languages, one per voice (`de` Thorsten, `en` LJSpeech): the rules below are German, the English
 * counterparts follow further down. Which one applies is decided by the voice, i.e. by the person's
 * language (`services/transkription/vorlesen.ts`).
 *
 * The voice speaks exactly what espeak-ng makes of the text, and espeak-ng reads number formats
 * literally: `09:00 Uhr` becomes "neun Uhr null null Uhr" (nine o'clock zero zero o'clock), `28.11.2026`
 * "achtundzwanzig Punkt elf Punkt …" (twenty-eight point eleven point …), `1.250,00 Euro` "… Komma null null
 * Euro" (… comma zero zero euro), `AN-2026-0317` begins with the word "an" (spike V10, phonetic
 * transcription in the container). This stage writes such places the way a human reads them aloud, and
 * removes markdown — the assistant's answers are markdown, and asterisks, hashes or
 * table bars do not belong in the audio.
 */

const MONATE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

const EINER = [
  '',
  'ein',
  'zwei',
  'drei',
  'vier',
  'fünf',
  'sechs',
  'sieben',
  'acht',
  'neun',
  'zehn',
  'elf',
  'zwölf',
  'dreizehn',
  'vierzehn',
  'fünfzehn',
  'sechzehn',
  'siebzehn',
  'achtzehn',
  'neunzehn',
];
const ZEHNER: Record<number, string> = { 2: 'zwanzig', 3: 'dreißig' };
const SONDER: Record<number, string> = { 1: 'ersten', 3: 'dritten', 7: 'siebten', 8: 'achten' };

/**
 * A calendar day as an ordinal number, inflected as after "am", "vom", "den", "bis zum" — this is how a
 * date appears in almost every answer. "Der 3. Dezember ist …" would correctly be "dritte"; that is rare and
 * stays understandable.
 */
export function ordnungszahl(tag: number): string {
  if (SONDER[tag]) return SONDER[tag];
  if (tag < 20) return `${EINER[tag]}ten`;
  const zehner = Math.floor(tag / 10);
  const einer = tag % 10;
  return `${einer ? `${EINER[einer]}und` : ''}${ZEHNER[zehner]}sten`;
}

function datumText(tag: number, monat: number, jahr: string | undefined): string | null {
  if (monat < 1 || monat > 12 || tag < 1 || tag > 31) return null;
  return `${ordnungszahl(tag)} ${MONATE[monat - 1]}${jahr ? ` ${jahr}` : ''}`;
}

/** Abbreviations that espeak-ng spells out or takes as a sentence end. */
const ABKUERZUNGEN: Array<[RegExp, string]> = [
  [/\bz\.\s?B\./g, 'zum Beispiel'],
  [/\bd\.\s?h\./g, 'das heißt'],
  [/\bu\.\s?a\./g, 'unter anderem'],
  [/\bbzw\./g, 'beziehungsweise'],
  [/\busw\./g, 'und so weiter'],
  [/\bggf\./g, 'gegebenenfalls'],
  [/\binkl\./g, 'inklusive'],
  [/\bzzgl\./g, 'zuzüglich'],
  [/\bca\./g, 'circa'],
  [/\bNr\./g, 'Nummer'],
  [/\bStk\./g, 'Stück'],
];

/** The languages the preparation knows — one per installed voice. */
export type VorleseSprache = 'de' | 'en';

/**
 * Write number formats the way a human reads them aloud. Order matters: first identifiers (otherwise
 * the date rule would take `2026-12` for a part), then date, time, amounts.
 */
export function aufbereiten(text: string, sprache: VorleseSprache = 'de'): string {
  if (sprache === 'en') return aufbereitenEn(text);
  let t = text;
  for (const [muster, ersatz] of ABKUERZUNGEN) t = t.replace(muster, ersatz);
  // ISO date 2026-12-03.
  t = t.replace(
    /\b(\d{4})-(\d{2})-(\d{2})\b/g,
    (m, j: string, mo: string, d: string) => datumText(Number(d), Number(mo), j) ?? m
  );
  // Identifiers RE-2026-0099, AN-2026-0317, K-1015: letters individually, year, running number without zeros.
  t = t.replace(
    /\b([A-ZÄÖÜ]{1,3})-(?:((?:19|20)\d\d)-)?(\d{2,6})\b/g,
    (_m, p: string, j: string | undefined, n: string) =>
      j
        ? `${p.split('').join(' ')} ${j} Nummer ${Number(n)}`
        : `${p.split('').join(' ')} ${Number(n)}`
  );
  // Date 28.11.2026, 01.12. and 3.12.26 (two-digit year stays as it is).
  t = t.replace(
    /\b(\d{1,2})\.(\d{1,2})\.(\d{4})?(?!\d)/g,
    (m, d: string, mo: string, j: string | undefined) => datumText(Number(d), Number(mo), j) ?? m
  );
  // "3. Dezember": ordinal instead of "drei. Dezember".
  t = t.replace(
    new RegExp(`\\b([1-9]|[12]\\d|3[01])\\.\\s+(${MONATE.join('|')})\\b`, 'g'),
    (_m, d: string, mo: string) => `${ordnungszahl(Number(d))} ${mo}`
  );
  // Time 09:00 (Uhr), 14:15:00 — "9 Uhr", "14 Uhr 15"; never "Uhr … Uhr".
  t = t.replace(
    /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s*Uhr\b)?/g,
    (_m, h: string, mi: string) =>
      Number(mi) === 0 ? `${Number(h)} Uhr` : `${Number(h)} Uhr ${Number(mi)}`
  );
  // Amounts 1.250,00 Euro / 980,50 € / 12 EUR — "1250 Euro", "980 Euro 50".
  t = t.replace(
    /\b(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?\s*(?:€|EUR\b|Euro\b)/g,
    (_m, ganz: string, cent: string | undefined) => {
      const c = Number(cent ?? 0);
      return `${ganz.replace(/\./g, '')} Euro${c ? ` ${c}` : ''}`;
    }
  );
  t = t.replace(/(\d)\s?%/g, '$1 Prozent');
  return t;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const ONES_EN = [
  '',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
];
const TENS_EN: Record<number, [string, string]> = {
  2: ['twentieth', 'twenty'],
  3: ['thirtieth', 'thirty'],
};

/** A calendar day as an English ordinal word: 3 → "third", 21 → "twenty-first". */
export function ordinalEn(day: number): string {
  if (day < 20) return ONES_EN[day] ?? String(day);
  const [rund, vor] = TENS_EN[Math.floor(day / 10)] ?? ['', ''];
  const einer = day % 10;
  return einer ? `${vor}-${ONES_EN[einer]}` : rund;
}

function dateEn(day: number, month: number, year: string | undefined): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${MONTHS[month - 1]} ${ordinalEn(day)}${year ? `, ${year}` : ''}`;
}

/** Abbreviations that espeak-ng spells out or takes as a sentence end — English. */
const ABBREVIATIONS_EN: Array<[RegExp, string]> = [
  [/\be\.\s?g\./gi, 'for example'],
  [/\bi\.\s?e\./gi, 'that is'],
  [/\betc\./g, 'et cetera'],
  [/\bapprox\./gi, 'approximately'],
  [/\bincl\./gi, 'including'],
  [/\bexcl\./gi, 'excluding'],
  [/\bvs\./g, 'versus'],
  [/\bpcs\./g, 'pieces'],
  [/\bNo\.\s?(?=\d)/g, 'number '],
];

/**
 * The English counterpart of `aufbereiten`: the same places, read the English way — "December third,
 * 2026", "9 o'clock", "10 30", "1250 euros and 50 cents", identifiers with "number".
 */
function aufbereitenEn(text: string): string {
  let t = text;
  for (const [muster, ersatz] of ABBREVIATIONS_EN) t = t.replace(muster, ersatz);
  // ISO date 2026-12-03.
  t = t.replace(
    /\b(\d{4})-(\d{2})-(\d{2})\b/g,
    (m, y: string, mo: string, d: string) => dateEn(Number(d), Number(mo), y) ?? m
  );
  // Identifiers RE-2026-0099, K-1015 — as in German, with "number".
  t = t.replace(
    /\b([A-ZÄÖÜ]{1,3})-(?:((?:19|20)\d\d)-)?(\d{2,6})\b/g,
    (_m, p: string, y: string | undefined, n: string) =>
      y
        ? `${p.split('').join(' ')} ${y} number ${Number(n)}`
        : `${p.split('').join(' ')} ${Number(n)}`
  );
  // Day-first date with dots (28.11.2026, from German records) — unambiguous, unlike 03/12/2026.
  t = t.replace(
    /\b(\d{1,2})\.(\d{1,2})\.(\d{4})?(?!\d)/g,
    (m, d: string, mo: string, y: string | undefined) => dateEn(Number(d), Number(mo), y) ?? m
  );
  // Time 09:00, 14:15:00 — "9 o'clock", "14 15", "8 oh 5".
  t = t.replace(
    /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s*o'clock\b)?/g,
    (_m, h: string, mi: string) => {
      const minute = Number(mi);
      if (minute === 0) return `${Number(h)} o'clock`;
      return minute < 10 ? `${Number(h)} oh ${minute}` : `${Number(h)} ${minute}`;
    }
  );
  // Amounts €1,250.00 / 980.50 € / 12 EUR — "1250 euros", "980 euros and 50 cents".
  const euros = (whole: string, cent: string | undefined) => {
    const ganz = whole.replace(/,/g, '');
    const c = Number(cent ?? 0);
    return `${ganz} ${ganz === '1' ? 'euro' : 'euros'}${c ? ` and ${c} ${c === 1 ? 'cent' : 'cents'}` : ''}`;
  };
  t = t.replace(
    /(?:€|\bEUR)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?\b/g,
    (_m, whole: string, cent: string | undefined) => euros(whole, cent)
  );
  t = t.replace(
    /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?\s*(?:€|EUR\b|euros?\b)/g,
    (_m, whole: string, cent: string | undefined) => euros(whole, cent)
  );
  t = t.replace(/(\d)\s?%/g, '$1 percent');
  return t;
}

/** What `ohneMarkdown` says instead of what it leaves out. */
const ERSATZ: Record<VorleseSprache, { code: string; link: string }> = {
  de: { code: 'Hier folgt ein Codeblock, den ich nicht vorlese.', link: 'ein Link' },
  en: { code: 'Here is a code block, which I will not read aloud.', link: 'a link' },
};

/** If a line ends without punctuation (heading, list item, table row), it gets a period. */
function mitSatzende(zeile: string): string {
  const z = zeile.trim();
  if (!z) return '';
  return /[.!?:;…]$/.test(z) ? z : `${z}.`;
}

function zellen(zeile: string): string[] {
  return zeile
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((z) => z.trim());
}

/**
 * Markdown to running text. Tables are read aloud row by row, each cell with its heading
 * ("Nummer RE-1, Betrag 100 Euro." — number RE-1, amount 100 euros) — a table without column names is only a series of numbers to the ear.
 * Code blocks are not read aloud, but named.
 */
export function ohneMarkdown(markdown: string, sprache: VorleseSprache = 'de'): string {
  const ersatz = ERSATZ[sprache];
  const aus: string[] = [];
  let kopf: string[] | null = null;
  let imCode = false;
  for (const roh of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(roh)) {
      if (!imCode) aus.push(ersatz.code);
      imCode = !imCode;
      continue;
    }
    if (imCode) continue;
    let z = roh;
    if (/^\s*\|.*\|\s*$/.test(z)) {
      const c = zellen(z);
      if (c.every((x) => /^:?-{2,}:?$/.test(x))) continue; // separator row |---|---|
      if (!kopf) {
        kopf = c;
        continue;
      }
      const paare = c.map((wert, i) => (kopf?.[i] && wert ? `${kopf[i]} ${wert}` : wert));
      aus.push(mitSatzende(paare.filter(Boolean).join(', ')));
      continue;
    }
    kopf = null;
    z = z
      .replace(/^\s{0,3}#{1,6}\s+/, '') // heading
      .replace(/^\s*>\s?/, '') // quote
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '') // list item, task
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // image
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // link
      .replace(/https?:\/\/\S+/g, ersatz.link)
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(^|[\s(„"])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?“"]|$)/g, '$1$2')
      .replace(/~~(.+?)~~/g, '$1');
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(z)) continue; // horizontal rule
    aus.push(mitSatzende(z));
  }
  return aus.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** A sentence ends at `.`, `!`, `?` or `…`, followed by whitespace and a sentence start. */
export function inSaetze(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+(?=[A-ZÄÖÜ0-9„"(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** No part longer than this — beyond it, splitting happens at punctuation within the sentence. */
export const TEIL_HOECHSTENS = 400;

function zerlegeLangen(satz: string): string[] {
  if (satz.length <= TEIL_HOECHSTENS) return [satz];
  const stuecke: string[] = [];
  let rest = satz;
  while (rest.length > TEIL_HOECHSTENS) {
    const fenster = rest.slice(0, TEIL_HOECHSTENS);
    const schnitt = Math.max(
      fenster.lastIndexOf('; '),
      fenster.lastIndexOf(': '),
      fenster.lastIndexOf(', ')
    );
    const bei = schnitt > TEIL_HOECHSTENS / 3 ? schnitt + 1 : fenster.lastIndexOf(' ');
    const ende = bei > 0 ? bei : TEIL_HOECHSTENS;
    stuecke.push(rest.slice(0, ende).trim());
    rest = rest.slice(ende).trim();
  }
  if (rest) stuecke.push(rest);
  return stuecke;
}

/**
 * The parts that are spoken one after another. The **first is a single sentence**, so that the first
 * audio comes quickly (spike V10: one sentence ≈ 0.3–0.9 s); the rest are merged up to `TEIL_HOECHSTENS`
 * — fewer calls, and the browser fetches the next one while the previous one plays.
 */
export function vorleseTeile(markdown: string, sprache: VorleseSprache = 'de'): string[] {
  const saetze = inSaetze(aufbereiten(ohneMarkdown(markdown, sprache), sprache)).flatMap(
    zerlegeLangen
  );
  if (saetze.length === 0) return [];
  const [erster, ...rest] = saetze as [string, ...string[]];
  const teile = [erster];
  let laufend = '';
  for (const s of rest) {
    if (laufend && laufend.length + 1 + s.length > TEIL_HOECHSTENS) {
      teile.push(laufend);
      laufend = s;
    } else {
      laufend = laufend ? `${laufend} ${s}` : s;
    }
  }
  if (laufend) teile.push(laufend);
  return teile;
}
