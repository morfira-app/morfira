// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * ADR 0591 / ADR 0069: an error is shown through `apiErrorLine(err, t)` or `describeApiError(err, t)` —
 * never as the raw `err.message`. The raw message of a server error without a key is English; through
 * the helpers the person reads the catalog text of its code in their language (the English text only as
 * the detail), and a message with a key in its translated form.
 *
 * Guard: in the frontend no raw error message is shown —
 * - `x instanceof Error ? x.message : …` (and `ApiClientError`),
 * - `query.error.message` / `mutation.error?.message`,
 * - `{err.message}` in JSX, `setX(err.message)`, `return err.message;`, a multi-line `? err.message`.
 * A deliberate exception (not shown to a person, e.g. a log line or a comparison) names its reason on
 * the same line: `error-text: ok (<reason>)`.
 */

const SRC = resolve(import.meta.dirname, '..');
const ERLAUBT = new Set(['lib/api-error-text.ts', 'lib/api-client.ts']);

const REGELN: Array<{ name: string; muster: RegExp }> = [
  {
    name: 'instanceof … ? x.message',
    muster: /instanceof\s+(?:ApiClientError|Error)\s*\?\s*[\w.?]+\.message\b/,
  },
  { name: 'query/mutation .error.message', muster: /\.error\??\.message\b/ },
  { name: '{err.message} in JSX', muster: /\{\s*(?:err|e|error|fehler|ex)\??\.message\s*\}/ },
  { name: 'setX(err.message)', muster: /\bset\w*\(\s*(?:err|e|error|fehler|ex)\??\.message\s*\)/ },
  { name: 'return err.message;', muster: /\breturn\s+(?:err|e|error|fehler|ex)\.message\s*;/ },
  {
    name: 'multi-line ternary ? err.message',
    muster: /^\s*\?\s*(?:err|e|error|fehler|ex)\.message\b/,
  },
];

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '__tests__') return [];
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return dateien(pfad);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [pfad] : [];
  });
}

export function verstoesse(quelle: string, datei: string): string[] {
  const treffer: string[] = [];
  quelle.split('\n').forEach((zeile, i) => {
    if (/error-text: ok \(.+\)/.test(zeile)) return;
    const code = zeile.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
    for (const regel of REGELN) {
      if (regel.muster.test(code)) treffer.push(`${datei}:${i + 1} ${regel.name}: ${zeile.trim()}`);
    }
  });
  return treffer;
}

describe('Guard: errors are shown through the helpers of lib/api-error-text.ts', () => {
  it('finds no raw error message in the frontend', () => {
    const treffer = dateien(SRC)
      .filter((d) => !ERLAUBT.has(relative(SRC, d)))
      .flatMap((d) => verstoesse(readFileSync(d, 'utf8'), relative(SRC, d)));
    expect(treffer).toEqual([]);
  });

  it('would catch each kind (counter-check)', () => {
    expect(
      verstoesse('setError(err instanceof Error ? err.message : String(err));', 'x')
    ).toHaveLength(1);
    expect(
      verstoesse('fehler: e instanceof ApiClientError ? e.message : t("x"),', 'x')
    ).toHaveLength(1);
    expect(verstoesse('<p>{mutation.error?.message}</p>', 'x')).toHaveLength(1);
    expect(verstoesse('<span>{err.message}</span>', 'x')).toHaveLength(1);
    expect(verstoesse('onError: (e: Error) => setFehler(e.message),', 'x')).toHaveLength(1);
    expect(verstoesse('  if (err instanceof Error) return err.message;', 'x')).toHaveLength(1);
    expect(verstoesse('            ? err.message', 'x')).toHaveLength(1);
    expect(verstoesse('setError(apiErrorLine(err, t));', 'x')).toEqual([]);
    expect(verstoesse('<p>{n.message}</p>', 'x')).toEqual([]);
    expect(
      verstoesse(
        'console.warn(e instanceof Error ? e.message : e); // error-text: ok (log only)',
        'x'
      )
    ).toEqual([]);
  });
});
