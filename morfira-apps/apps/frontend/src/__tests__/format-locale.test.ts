// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { toFormatLocale, useRegionalStore } from '../lib/format-locale.js';

/**
 * ADR 0590: dates, numbers and amounts are formatted with the interface language plus the region of
 * the instance (`en` + `DE` → `en-DE`), and amounts without a currency of their own use the instance
 * currency.
 *
 * Guard: in the frontend and the shared packages no formatting call takes its locale from anywhere
 * else —
 * - no fixed `'de-DE'` (German formats for everyone),
 * - no `toLocaleString()` / `toLocaleDateString()` / `toLocaleTimeString()` without a locale (the
 *   browser decides, independent of the language Morfira shows),
 * - no `i18n.language` as the locale of a formatting call (language only: `en` means US formats),
 * - no fixed `'EUR'` (the instance currency applies),
 * - no `i18n.language` handed on to a formatting helper (`locale: i18n.language`, `formatDate(…,
 *   i18n.language)`) — the language alone, one step removed,
 * - no list of month or weekday names (`['Mo', 'Di', …]`): `Intl` knows them in every language. The
 *   calendar had two, and showed “Dezember 2026” on an English page.
 * A deliberate exception names its reason on the same line: `format-locale: ok (<reason>)`.
 */

const FRONTEND = resolve(import.meta.dirname, '..');
const PACKAGES = resolve(import.meta.dirname, '../../../../packages');

const REGELN: Array<{ name: string; muster: RegExp }> = [
  { name: "fixed 'de-DE'", muster: /['"]de-DE['"]/ },
  { name: 'toLocale…String() without a locale', muster: /\.toLocale(?:Date|Time)?String\(\s*\)/ },
  {
    name: 'i18n.language as formatting locale',
    muster:
      /(?:toLocale(?:Date|Time)?String|Intl\.(?:NumberFormat|DateTimeFormat|RelativeTimeFormat|ListFormat|PluralRules))\(\s*i18n\.language/,
  },
  { name: "fixed 'EUR'", muster: /['"]EUR['"]/ },
  {
    // The language handed on to a formatting helper: `locale: i18n.language`, `const locale =
    // i18n.language`, or a known helper called with it.
    name: 'i18n.language handed to a formatting helper',
    muster:
      /\blocale\s*[:=]\s*i18n\.language\b|\b(?:format\w*|betrag|diagrammBeschriftungen)\([^)]*\bi18n\.language\b/,
  },
  {
    // One name of each list is enough: month and weekday names never stand alone.
    name: 'fixed month or weekday names',
    muster: /['"](?:Januar|Jan|January|Montag|Mo|Monday|Mon)['"]/,
  },
];

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') return [];
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return dateien(pfad);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [pfad] : [];
  });
}

export function verstoesse(quelle: string, datei: string): string[] {
  const treffer: string[] = [];
  quelle.split('\n').forEach((zeile, i) => {
    if (/format-locale: ok \(.+\)/.test(zeile)) return;
    const code = zeile.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
    for (const regel of REGELN) {
      if (regel.muster.test(code)) treffer.push(`${datei}:${i + 1} ${regel.name}: ${zeile.trim()}`);
    }
  });
  return treffer;
}

describe('toFormatLocale', () => {
  it('combines the language with the region', () => {
    expect(toFormatLocale('en', 'DE')).toBe('en-DE');
    expect(toFormatLocale('de', 'AT')).toBe('de-AT');
    expect(toFormatLocale('en-US', 'IE')).toBe('en-IE');
  });

  it('Intl formats en-DE with English words and German date order', () => {
    const d = new Date(Date.UTC(2026, 11, 8, 12));
    expect(new Intl.DateTimeFormat('en-DE', { timeZone: 'UTC' }).format(d)).toBe('08/12/2026');
    expect(new Intl.DateTimeFormat('en-DE', { month: 'long', timeZone: 'UTC' }).format(d)).toBe(
      'December'
    );
    expect(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).format(d)).toBe('12/8/2026');
  });
});

describe('the regional store', () => {
  beforeEach(() => useRegionalStore.setState({ region: 'DE', currency: 'EUR' }));

  it('takes valid values and ignores malformed ones', () => {
    useRegionalStore.getState().setRegional({ region: 'IE', currency: 'EUR' });
    expect(useRegionalStore.getState().region).toBe('IE');
    useRegionalStore.getState().setRegional({ region: 'ie', currency: 'euro' });
    expect(useRegionalStore.getState()).toMatchObject({ region: 'IE', currency: 'EUR' });
    useRegionalStore.getState().setRegional({ region: null, currency: 'CHF' });
    expect(useRegionalStore.getState()).toMatchObject({ region: 'IE', currency: 'CHF' });
  });
});

describe('Guard: formatting takes its locale from lib/format-locale.ts', () => {
  it('finds no violation in the frontend and the shared packages', () => {
    const treffer: string[] = [];
    for (const [wurzel, name] of [
      [FRONTEND, 'frontend'],
      [PACKAGES, 'packages'],
    ] as const) {
      for (const datei of dateien(wurzel)) {
        const rel = relative(wurzel, datei);
        if (rel === 'lib/format-locale.ts') continue;
        treffer.push(...verstoesse(readFileSync(datei, 'utf8'), `${name}/${rel}`));
      }
    }
    expect(treffer).toEqual([]);
  });

  it('would catch each kind (counter-check)', () => {
    expect(verstoesse("n.toLocaleString('de-DE')", 'x')).toHaveLength(1);
    expect(verstoesse('d.toLocaleDateString()', 'x')).toHaveLength(1);
    expect(verstoesse('new Intl.NumberFormat(i18n.language, {})', 'x')).toHaveLength(1);
    expect(verstoesse("currency: 'EUR',", 'x')).toHaveLength(1);
    expect(verstoesse('const locale = i18n.language;', 'x')).toHaveLength(1);
    expect(verstoesse('{ locale: i18n.language, row }', 'x')).toHaveLength(1);
    expect(verstoesse('formatDate(v.created_at, i18n.language)', 'x')).toHaveLength(1);
    expect(verstoesse("const WEEKDAYS = ['Mo', 'Di', 'Mi'];", 'x')).toHaveLength(1);
    expect(verstoesse("  'January',", 'x')).toHaveLength(1);
    expect(verstoesse("'Accept-Language': i18n.language,", 'x')).toEqual([]);
    expect(verstoesse('sortRows(rows, acc, desc, i18n.language)', 'x')).toEqual([]);
    expect(
      verstoesse("currency: 'EUR', // format-locale: ok (AI costs have their own setting)", 'x')
    ).toEqual([]);
    expect(verstoesse('n.toLocaleString(locale, { maximumFractionDigits: 2 })', 'x')).toEqual([]);
    expect(verstoesse("label.toLocaleLowerCase('de')", 'x')).toEqual([]);
  });
});
