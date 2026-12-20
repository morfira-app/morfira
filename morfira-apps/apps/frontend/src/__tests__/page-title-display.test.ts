// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **A page title is shown through `pageText`, never raw.** Title, heading and help of a page may
 * be `$i18n` nodes (ADR 0026, Mehrsprachigkeit AP5b). Rendered raw, React throws on the object or
 * — inside a `t()` interpolation — the menu reads `[object Object]`. Before AP5b five places did
 * exactly that (menu, page manager, page list, start-page choice, public view).
 *
 * The check reads the source: a JSX expression or a `title:` interpolation value that is nothing
 * but `….meta.title|heading|help` (optionally with `??`/`||` fallback). Editor fields that bind
 * the raw value (`value={meta.title}`) are not shown text and stay allowed.
 */

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), '..');
const FELD = String.raw`[\w.?]*\bmeta\??\.(?:title|heading|help)\b`;
const MUSTER = [
  new RegExp(String.raw`(?<!value=)\{\s*${FELD}\s*(?:\?\?|\|\||\})`),
  new RegExp(String.raw`\btitle:\s*${FELD}\s*[,}]`),
];

function dateien(verzeichnis: string): string[] {
  return readdirSync(verzeichnis).flatMap((eintrag) => {
    if (eintrag === '__tests__' || eintrag === 'node_modules') return [];
    const pfad = join(verzeichnis, eintrag);
    if (statSync(pfad).isDirectory()) return dateien(pfad);
    return /\.tsx?$/.test(eintrag) && !/\.test\.tsx?$/.test(eintrag) ? [pfad] : [];
  });
}

export function rohAnzeigen(quelle: string): string[] {
  return quelle
    .split('\n')
    .filter((zeile) => !/^\s*(\/\/|\*|\/\*)/.test(zeile))
    .filter((zeile) => MUSTER.some((m) => m.test(zeile)))
    .map((zeile) => zeile.trim());
}

describe('page titles are shown in the reader’s language', () => {
  it('no source renders meta.title/heading/help raw', () => {
    const funde = dateien(WURZEL).flatMap((datei) =>
      rohAnzeigen(readFileSync(datei, 'utf8')).map((z) => `${relative(WURZEL, datei)}: ${z}`)
    );
    expect(funde).toEqual([]);
  });

  it('recognizes the raw forms and lets the localized and editor forms pass', () => {
    expect(rohAnzeigen('<span>{page.meta.title}</span>')).toHaveLength(1);
    expect(rohAnzeigen('{p.meta.title ?? p.slug}')).toHaveLength(1);
    expect(rohAnzeigen("t('x', { title: page.meta.title })")).toHaveLength(1);
    expect(rohAnzeigen('{text(page.meta.title) || page.slug}')).toEqual([]);
    expect(rohAnzeigen('value={meta.title}')).toEqual([]);
    expect(rohAnzeigen('checked={meta.headingVisible !== false}')).toEqual([]);
  });
});
