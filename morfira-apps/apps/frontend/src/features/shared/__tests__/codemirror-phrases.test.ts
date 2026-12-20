// @vitest-environment node
import { describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditorState } from '@codemirror/state';
import de from '../../../locales/de.json';
import en from '../../../locales/en.json';
import { CODEMIRROR_PHRASES, codeMirrorPhrases } from '../codemirror-phrases.js';

/**
 * Guard: CodeMirror's own texts speak the reader's language (Mehrsprachigkeit AP12).
 *
 * The phrase table must know every phrase the installed CodeMirror packages ask for — an update
 * that adds one would otherwise bring an English word into the German search panel unnoticed —
 * and every editor must load the table.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PNPM = resolve(SRC, '../../../node_modules/.pnpm');

/** Every `phrase("…")` / `phrase(view, "…")` literal in the installed @codemirror packages. */
function installedPhrases(): Set<string> {
  const found = new Set<string>();
  for (const dir of readdirSync(PNPM).filter((d) => d.startsWith('@codemirror+'))) {
    const pkgs = join(PNPM, dir, 'node_modules/@codemirror');
    if (!existsSync(pkgs)) continue;
    for (const pkg of readdirSync(pkgs)) {
      const file = join(pkgs, pkg, 'dist/index.js');
      if (!existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/phrase\((?:\w+(?:\.\w+)*,\s*)?"([^"]+)"/g)) found.add(m[1]!);
      for (const m of text.matchAll(/phrase\([\w.]+ \? "([^"]+)" : "([^"]+)"\)/g)) {
        found.add(m[1]!);
        found.add(m[2]!);
      }
    }
  }
  return found;
}

async function phrasesIn(lng: 'de' | 'en') {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    fallbackLng: false,
    resources: { de: { translation: de }, en: { translation: en } },
  });
  return EditorState.create({ extensions: codeMirrorPhrases(instance.t) });
}

describe('CodeMirror phrases', () => {
  it('the table knows every phrase of the installed packages', () => {
    const installed = installedPhrases();
    expect(installed.size).toBeGreaterThan(10);
    expect([...installed].filter((p) => !(p in CODEMIRROR_PHRASES)).sort()).toEqual([]);
  });

  it.each(['de', 'en'] as const)('every phrase has a text in %s', async (lng) => {
    const state = await phrasesIn(lng);
    const missing = Object.keys(CODEMIRROR_PHRASES).filter((p) => {
      const text = state.phrase(p);
      return !text || text.startsWith('codeEditor.');
    });
    expect(missing).toEqual([]);
  });

  it('the German search panel speaks German, and the count survives', async () => {
    const state = await phrasesIn('de');
    expect(state.phrase('Find')).toBe('Suchen');
    expect(state.phrase('replace all')).toBe('alle ersetzen');
    expect(state.phrase('replaced $ matches', 3)).toBe('3 Treffer ersetzt');
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

describe('every code editor', () => {
  it('loads the phrases', () => {
    const editors = files(SRC).filter((f) => /<CodeMirror\b/.test(readFileSync(f, 'utf8')));
    expect(editors.length).toBeGreaterThan(0);
    const without = editors
      .filter((f) => !readFileSync(f, 'utf8').includes('codeMirrorPhrases('))
      .map((f) => relative(SRC, f));
    expect(without).toEqual([]);
  });
});
