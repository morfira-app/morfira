/**
 * Statutory holidays in Germany, nationwide and per state (ADR 0306).
 *
 * Computed locally, without an external service: The movable holidays hang on Easter Sunday (Gauss, in the
 * form of Meeus/Jones/Butcher for the Gregorian calendar), the Buß- und Bettag (day of repentance and prayer) on the Wednesday before
 * 23 November, all others on a fixed day. The names travel as keys; the interface
 * translates them (`calendar.holiday.<key>`).
 *
 * Deliberately not included: holidays that apply only in individual municipalities — Corpus Christi in parts
 * of Saxony and Thuringia, the Augsburg Peace Festival. Assumption Day applies in Bavaria in the
 * municipalities with a predominantly Catholic population, which is the large majority; it is therefore included for
 * all of Bavaria. The rules are reliable from 1995 (since then no nationwide Buß- und Bettag).
 */

export const BUNDESLAENDER = [
  'BW',
  'BY',
  'BE',
  'BB',
  'HB',
  'HH',
  'HE',
  'MV',
  'NI',
  'NW',
  'RP',
  'SL',
  'SN',
  'ST',
  'SH',
  'TH',
] as const;

export type Bundesland = (typeof BUNDESLAENDER)[number];

/** `DE` = only the nationwide holidays, otherwise a state (ISO 3166-2 without `DE-`). */
export type HolidayRegion = 'DE' | Bundesland;

export type HolidayKey =
  | 'neujahr'
  | 'heiligeDreiKoenige'
  | 'frauentag'
  | 'karfreitag'
  | 'ostersonntag'
  | 'ostermontag'
  | 'tagDerArbeit'
  | 'tagDerBefreiung'
  | 'himmelfahrt'
  | 'tagDesVolksaufstands'
  | 'pfingstsonntag'
  | 'pfingstmontag'
  | 'fronleichnam'
  | 'mariaeHimmelfahrt'
  | 'weltkindertag'
  | 'deutscheEinheit'
  | 'reformationstag'
  | 'allerheiligen'
  | 'bussUndBettag'
  | 'weihnachten1'
  | 'weihnachten2';

/** A valid region or `null` (not set, unknown). Upper/lower case and `DE-` prefix irrelevant. */
export function normalizeHolidayRegion(value: unknown): HolidayRegion | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toUpperCase().replace(/^DE-/, '');
  if (v === 'DE') return 'DE';
  return (BUNDESLAENDER as readonly string[]).includes(v) ? (v as Bundesland) : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const tag = (jahr: number, monat: number, t: number) => `${jahr}-${pad(monat)}-${pad(t)}`;

/** Easter Sunday of a year as `YYYY-MM-DD` (Gregorian). */
export function easterSunday(jahr: number): string {
  const a = jahr % 19;
  const b = Math.floor(jahr / 100);
  const c = jahr % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31);
  const t = ((h + l - 7 * m + 114) % 31) + 1;
  return tag(jahr, monat, t);
}

function plusTage(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Wednesday before 23 November — i.e. the last Wednesday from 16 to 22 November. */
function bussUndBettag(jahr: number): string {
  const wochentag = new Date(Date.UTC(jahr, 10, 22)).getUTCDay(); // 0 = Sonntag, 3 = Mittwoch
  return tag(jahr, 11, 22 - ((wochentag - 3 + 7) % 7));
}

interface Regel {
  key: HolidayKey;
  datum: (jahr: number, ostern: string) => string;
  /** `true` = nationwide, otherwise the states (in this year). */
  gilt: (jahr: number, land: Bundesland | null) => boolean;
}

const bundesweit = () => true;
const in_ =
  (...laender: Bundesland[]) =>
  (_jahr: number, land: Bundesland | null) =>
    land !== null && laender.includes(land);

const REGELN: Regel[] = [
  { key: 'neujahr', datum: (j) => tag(j, 1, 1), gilt: bundesweit },
  { key: 'heiligeDreiKoenige', datum: (j) => tag(j, 1, 6), gilt: in_('BW', 'BY', 'ST') },
  {
    key: 'frauentag',
    datum: (j) => tag(j, 3, 8),
    gilt: (j, land) => (land === 'BE' && j >= 2019) || (land === 'MV' && j >= 2023),
  },
  { key: 'karfreitag', datum: (_j, o) => plusTage(o, -2), gilt: bundesweit },
  { key: 'ostersonntag', datum: (_j, o) => o, gilt: in_('BB') },
  { key: 'ostermontag', datum: (_j, o) => plusTage(o, 1), gilt: bundesweit },
  { key: 'tagDerArbeit', datum: (j) => tag(j, 5, 1), gilt: bundesweit },
  {
    // One-off for the 75th and 80th anniversary of the end of the war.
    key: 'tagDerBefreiung',
    datum: (j) => tag(j, 5, 8),
    gilt: (j, land) => land === 'BE' && (j === 2020 || j === 2025),
  },
  { key: 'himmelfahrt', datum: (_j, o) => plusTage(o, 39), gilt: bundesweit },
  {
    // One-off for the 75th anniversary of the 1953 uprising (Berlin Holiday Act, July 2024).
    key: 'tagDesVolksaufstands',
    datum: (j) => tag(j, 6, 17),
    gilt: (j, land) => land === 'BE' && j === 2028,
  },
  { key: 'pfingstsonntag', datum: (_j, o) => plusTage(o, 49), gilt: in_('BB') },
  { key: 'pfingstmontag', datum: (_j, o) => plusTage(o, 50), gilt: bundesweit },
  {
    key: 'fronleichnam',
    datum: (_j, o) => plusTage(o, 60),
    gilt: in_('BW', 'BY', 'HE', 'NW', 'RP', 'SL'),
  },
  { key: 'mariaeHimmelfahrt', datum: (j) => tag(j, 8, 15), gilt: in_('BY', 'SL') },
  {
    key: 'weltkindertag',
    datum: (j) => tag(j, 9, 20),
    gilt: (j, land) => land === 'TH' && j >= 2019,
  },
  { key: 'deutscheEinheit', datum: (j) => tag(j, 10, 3), gilt: bundesweit },
  {
    // 2017 (500 years of the Reformation) one-off nationwide; in the north permanent since 2018.
    key: 'reformationstag',
    datum: (j) => tag(j, 10, 31),
    gilt: (j, land) =>
      j === 2017 ||
      (land !== null &&
        (['BB', 'MV', 'SN', 'ST', 'TH'].includes(land) ||
          (j >= 2018 && ['HB', 'HH', 'NI', 'SH'].includes(land)))),
  },
  { key: 'allerheiligen', datum: (j) => tag(j, 11, 1), gilt: in_('BW', 'BY', 'NW', 'RP', 'SL') },
  { key: 'bussUndBettag', datum: (j) => bussUndBettag(j), gilt: in_('SN') },
  { key: 'weihnachten1', datum: (j) => tag(j, 12, 25), gilt: bundesweit },
  { key: 'weihnachten2', datum: (j) => tag(j, 12, 26), gilt: bundesweit },
];

/** The holidays of a year: calendar day → key of the name. */
export function holidaysOfYear(jahr: number, region: HolidayRegion): Map<string, HolidayKey> {
  const land = region === 'DE' ? null : region;
  const ostern = easterSunday(jahr);
  const out = new Map<string, HolidayKey>();
  for (const r of REGELN) if (r.gilt(jahr, land)) out.set(r.datum(jahr, ostern), r.key);
  return new Map([...out].sort(([a], [b]) => a.localeCompare(b)));
}

/** The holidays of all years from `start` to `end` (calendar days `YYYY-MM-DD`). */
export function holidaysBetween(
  start: string,
  end: string,
  region: HolidayRegion
): Map<string, HolidayKey> {
  const out = new Map<string, HolidayKey>();
  const von = Number(start.slice(0, 4));
  const bis = Math.min(Number(end.slice(0, 4)), von + 10);
  for (let j = von; j <= bis; j++) for (const [d, k] of holidaysOfYear(j, region)) out.set(d, k);
  return out;
}
