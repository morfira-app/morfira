import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { AppError } from '../middleware/error-handler.js';

/**
 * ADR 0591: the message of an `AppError` is English and stable — agents, MCP clients, logs and tests
 * read it. The person sees it in their language through `withMessageKey('serverErrors.…', params)`:
 * the key lives in the frontend's language files.
 *
 * Guard:
 * 1. no German literal as the message of `new AppError(…)` (the same language detection as the
 *    comment guard `scripts/audit/comment-language.py`),
 * 2. every key the backend names (`'serverErrors.…'`, in `withMessageKey` or a table of keys) is in
 *    `de.json` and `en.json`, with the same placeholders in both; none is put together at run time,
 * 3. every key under `serverErrors` is used by the backend (no orphan stays behind when a message goes),
 * 4. ratchet: the German string literals of each backend file (outside logger calls) may only become
 *    fewer — `server-deutsch-baseline.json`. They are texts for agents and models (AP9), texts without a
 *    browser (AP4d), operations checks (AP4c) and stored texts (AP4e); each step lowers the count. A file
 *    with fewer than its baseline fails too, so the baseline follows the progress:
 *    `MORFIRA_BASELINE_SCHREIBEN=1 npx vitest run src/__tests__/server-fehlertexte.test.ts` writes it.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = fileURLToPath(new URL('../../../frontend/src/locales/', import.meta.url));

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === '__tests__' || n === 'node_modules') return [];
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return dateien(p);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

// --- language detection, ported from scripts/audit/comment-language.py (is_german) --------------
const DE_WORDS = new Set(
  `der die das den dem des und nicht ist sind wird werden wurde wurden ein eine einen einem einer
  eines mit für auf sonst weil kein keine keinen keiner wenn nur auch noch schon bei aus nach vor
  über unter zum zur im am vom wie wer wo hier dann damit dass oder aber kann muss soll darf sich
  sie wir ihr diese dieser dieses diesen jede jeder jedes alle immer nie bis seit statt ohne gegen
  durch zu als hat haben gibt gilt steht liegt geht fehlt ob denn weder sondern sowie bzw nämlich
  trotzdem deshalb daher erst beim bleibt kommt`.split(/\s+/)
);
const EN_WORDS = new Set(
  `the a an and is are be not with for when this that only from to of on it if then else by or
  which should must was were has have does do can cannot into we you returns return used use uses
  its no any each all been being but so than there these those they what where who why how`.split(
    /\s+/
  )
);
// Unlike the comment guard, „ also ends at a straight quote: messages often write „${name}" — the
// opening mark would otherwise swallow the whole sentence up to the next closing mark.
const QUOTED = /„[^“”"]*[“”"]|“[^”]*”|"[^"]*"|`[^`]*`|«[^»]*»|»[^«]*«/g;
const IDENTIFIER = /\b\w+_\w+\b|\b[ÄÖÜ]\d+\b/g;

export function istDeutsch(text: string): boolean {
  const ohne = text.replace(QUOTED, ' ').replace(IDENTIFIER, ' ');
  let de = 0;
  let en = 0;
  for (const w of ohne.match(/[A-Za-zÄÖÜäöüß]+/g) ?? []) {
    const lw = w.toLowerCase();
    if (/[äöüÄÖÜß]/.test(w) || DE_WORDS.has(lw)) de++;
    else if (EN_WORDS.has(lw)) en++;
  }
  return de > en;
}

/** The literal text of a message argument; `${…}` parts become a space. */
function literal(n: ts.Node): string | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) {
    return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ');
  }
  if (ts.isParenthesizedExpression(n)) return literal(n.expression);
  if (ts.isBinaryExpression(n)) return `${literal(n.left) ?? ''} ${literal(n.right) ?? ''}`;
  if (ts.isConditionalExpression(n)) {
    return `${literal(n.whenTrue) ?? ''} ${literal(n.whenFalse) ?? ''}`;
  }
  return null;
}

interface Fund {
  ort: string;
  text: string;
}

/** German messages and used keys of one source. */
export function untersuche(quelle: string, name: string): { deutsch: Fund[]; schluessel: Fund[] } {
  const sf = ts.createSourceFile(name, quelle, ts.ScriptTarget.Latest, true);
  const deutsch: Fund[] = [];
  const schluessel: Fund[] = [];
  const ort = (n: ts.Node) =>
    `${name}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const besuche = (n: ts.Node): void => {
    if (ts.isNewExpression(n) && n.expression.getText(sf) === 'AppError') {
      const arg = n.arguments?.[2];
      const text = arg ? literal(arg) : null;
      if (arg && text && istDeutsch(text)) deutsch.push({ ort: ort(arg), text });
    }
    // Every literal that names a key — directly in `withMessageKey('…')` or in a table of keys.
    if (
      (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) &&
      n.text.startsWith('serverErrors.')
    ) {
      schluessel.push({ ort: ort(n), text: n.text });
    }
    // A key put together at run time cannot be checked.
    if (ts.isTemplateExpression(n) && n.head.text.startsWith('serverErrors.')) {
      schluessel.push({ ort: ort(n), text: '<key put together at run time>' });
    }
    ts.forEachChild(n, besuche);
  };
  besuche(sf);
  return { deutsch, schluessel };
}

type Baum = { [k: string]: string | Baum };
const sprache = (l: string) => JSON.parse(readFileSync(join(LOCALES, `${l}.json`), 'utf8')) as Baum;

function nachschlagen(baum: Baum, schluessel: string): string | undefined {
  let knoten: string | Baum | undefined = baum;
  for (const teil of schluessel.split('.')) {
    if (!knoten || typeof knoten === 'string') return undefined;
    knoten = knoten[teil];
  }
  return typeof knoten === 'string' ? knoten : undefined;
}

function blaetter(baum: Baum, praefix: string): string[] {
  return Object.entries(baum).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${praefix}.${k}`] : blaetter(v, `${praefix}.${k}`)
  );
}

const platzhalter = (s: string) => [...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort();

const LOGGER = /^(?:logger|log|this\.log|console)\.\w+$/;
const KENNUNG = /^[a-z0-9._-]+$/;

/** German string literals of one source, outside logger calls and imports (ratchet, point 4). */
export function deutscheLiterale(quelle: string, name: string): string[] {
  const sf = ts.createSourceFile(name, quelle, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const besuche = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isCallExpression(n) && LOGGER.test(n.expression.getText(sf))) return;
    let text: string | null = null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) text = n.text;
    else if (ts.isTemplateExpression(n)) {
      text = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ');
    }
    if (text !== null && !KENNUNG.test(text) && istDeutsch(text)) out.push(text);
    ts.forEachChild(n, besuche);
  };
  besuche(sf);
  return out;
}

const BASELINE = fileURLToPath(new URL('./server-deutsch-baseline.json', import.meta.url));

// Counted once while the file loads — parsing every source inside a test ran past the test timeout
// when the whole suite shares the machine.
// The server's German text catalog (ADR 0592) is German by purpose.
const KATALOG = /^services\/texte\/de(\.ts|\/)/;
const ist: Record<string, number> = {};
for (const d of dateien(SRC).filter((x) => !KATALOG.test(relative(SRC, x)))) {
  const n = deutscheLiterale(readFileSync(d, 'utf8'), relative(SRC, d)).length;
  if (n > 0) ist[relative(SRC, d)] = n;
}

const funde = dateien(SRC).map((d) => untersuche(readFileSync(d, 'utf8'), relative(SRC, d)));
const deutsch = funde.flatMap((f) => f.deutsch);
const schluessel = funde.flatMap((f) => f.schluessel);
const de = sprache('de');
const en = sprache('en');

describe('Server error messages (ADR 0591)', () => {
  it('no AppError carries a German message', () => {
    expect(deutsch.map((f) => `${f.ort}: ${f.text}`)).toEqual([]);
  });

  it('finds keys at all (otherwise the guard checks nothing)', () => {
    expect(schluessel.length).toBeGreaterThan(100);
  });

  it('every key is in de.json and en.json, with the same placeholders', () => {
    const fehler: string[] = [];
    for (const { ort, text } of schluessel) {
      if (!text.startsWith('serverErrors.')) {
        fehler.push(`${ort}: ${text} (keys live under serverErrors.)`);
        continue;
      }
      const d = nachschlagen(de, text);
      const e = nachschlagen(en, text);
      if (d === undefined) fehler.push(`${ort}: ${text} missing in de.json`);
      if (e === undefined) fehler.push(`${ort}: ${text} missing in en.json`);
      if (d !== undefined && e !== undefined && platzhalter(d).join() !== platzhalter(e).join()) {
        fehler.push(
          `${ort}: ${text} placeholders differ (de ${platzhalter(d)} / en ${platzhalter(e)})`
        );
      }
    }
    expect(fehler).toEqual([]);
  });

  it('every key under serverErrors is used', () => {
    const benutzt = new Set(schluessel.map((s) => s.text));
    const baum = de['serverErrors'];
    const alle = baum && typeof baum !== 'string' ? blaetter(baum, 'serverErrors') : [];
    expect(alle.filter((k) => !benutzt.has(k))).toEqual([]);
  });

  it('ratchet: German string literals per file only become fewer', () => {
    const sortiert = Object.fromEntries(Object.entries(ist).sort(([a], [b]) => a.localeCompare(b)));
    if (process.env['MORFIRA_BASELINE_SCHREIBEN'] === '1') {
      writeFileSync(BASELINE, JSON.stringify(sortiert, null, 2) + '\n');
    }
    const basis = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, number>;
    const mehr = Object.entries(ist)
      .filter(([d, n]) => n > (basis[d] ?? 0))
      .map(
        ([d, n]) => `${d}: ${n} German literals, baseline ${basis[d] ?? 0} — write it in English`
      );
    const weniger = Object.entries(basis)
      .filter(([d, n]) => (ist[d] ?? 0) < n)
      .map(([d, n]) => `${d}: ${ist[d] ?? 0} < baseline ${n} — lower the baseline (see header)`);
    expect([...mehr, ...weniger]).toEqual([]);
  });

  it('the ratchet counts German literals, not identifiers or log lines (counter-check)', () => {
    const probe = deutscheLiterale(
      [
        "const a = 'Konto nicht gefunden';",
        "const b = 'nicht-eingerichtet';",
        "logger.warn({}, 'Das wird nicht gezählt');",
        "const c = 'Account not found';",
        'const d = `Höchstens ${n} Zeichen`;',
      ].join('\n'),
      'probe.ts'
    );
    expect(probe).toEqual(['Konto nicht gefunden', 'Höchstens   Zeichen']);
  });

  it('the error body carries the key and its values', () => {
    const err = new AppError(404, 'NOT_FOUND', 'Account not found').withMessageKey(
      'serverErrors.adminKonten.accountNotFound',
      { name: 'x' }
    );
    expect(err.message).toBe('Account not found');
    expect(err.messageKey).toBe('serverErrors.adminKonten.accountNotFound');
    expect(err.messageParams).toEqual({ name: 'x' });
  });

  it('would catch each kind (counter-check)', () => {
    const probe = untersuche(
      [
        "throw new AppError(404, 'NOT_FOUND', 'Konto nicht gefunden');",
        'throw new AppError(400, `BAD`, `Höchstens ${n} Zeichen`);',
        "throw new AppError(404, 'NOT_FOUND', 'Account not found').withMessageKey('serverErrors.a.b');",
        "throw new AppError(400, 'X', 'Field \"Straße\" is missing');",
        'const key = `serverErrors.t.${art}`;',
      ].join('\n'),
      'probe.ts'
    );
    expect(probe.deutsch.map((f) => f.text)).toEqual([
      'Konto nicht gefunden',
      'Höchstens   Zeichen',
    ]);
    expect(probe.schluessel.map((f) => f.text)).toEqual([
      'serverErrors.a.b',
      '<key put together at run time>',
    ]);
  });
});
