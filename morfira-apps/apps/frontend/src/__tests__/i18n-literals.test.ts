// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard for **rule 14** (UI texts via i18n): no new German string literal in
 * components — `t('key')` with an entry in `de.json` **and** `en.json`.
 *
 * Why this test is needed: the rule had stood in the CLAUDE.md for a long time but had no
 * automated guard — and that is exactly what the control file predicts about such rules (“rules
 * without guards erode”). In an inventory on 2026-08-12 **seven**
 * unnoticed violations were found: “Keine Daten vorhanden.” (no data available) in `chart`, `sparkline`, `timeline` and `tree`,
 * plus four literals in `transfer-list` and `dialog`. None of them was ill will; they simply
 * were never noticed by anyone. From here on they stand out in the test run.
 *
 * **Deliberately conservative.** The test looks for German markers (umlauts, a small catalog of
 * unambiguous words) in text that lands with the user: JSX text nodes, `aria-label`, `title`,
 * `placeholder` and string defaults behind `??`. It is not a language detector — it overlooks an English
 * literal. That is intentional: a guard with false alarms gets switched off, and the
 * practical erosion here ran via German texts.
 */

const SRC = resolve(process.cwd(), 'src');

/** Unambiguously German markers — umlauts plus a catalog that does not occur in code identifiers. */
const GERMAN =
  /[äöüßÄÖÜ]|(?:^|[\s>"'`(])(?:Keine|Kein|Nicht|Nichts|Neue[rs]?|Alle|Wird|Wurde|Bitte|Fehler|Speichern|Laden|Löschen|Abbrechen|Auswahl|Verfügbar|Ausgewählt|Einträge|Vorhanden|Schließen|Öffnen|Zurück|Weiter|Ändern)(?:$|[\s<"'`.,!?)])/;

/** Attributes whose value the user reads (as opposed to `className`, `data-*`, `id`). */
const USER_FACING_ATTR = /\b(?:aria-label|aria-description|title|placeholder|alt)="([^"]+)"/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__' || entry === 'locales') continue;
      walk(full, out);
    } else if (entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/** Remove comment lines and blocks — this guard is about UI text; comment language is checked by scripts/audit/comment-language.py. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

interface Finding {
  file: string;
  line: number;
  text: string;
}

function findLiterals(): Finding[] {
  const out: Finding[] = [];
  for (const file of walk(SRC)) {
    const raw = readFileSync(file, 'utf8');
    const src = stripComments(raw);
    src.split('\n').forEach((line, i) => {
      const report = (text: string) => {
        out.push({ file: relative(SRC, file), line: i + 1, text: text.trim().slice(0, 80) });
      };

      // 1) User-visible attributes with fixed text.
      for (const m of line.matchAll(USER_FACING_ATTR)) {
        if (GERMAN.test(m[1]!)) report(m[0]!);
      }

      // 2) String defaults behind `??` (the case that was overlooked first when cleaning up).
      for (const m of line.matchAll(/\?\?\s*'([^']{3,})'/g)) {
        if (GERMAN.test(m[1]!)) report(m[0]!);
      }

      // 3) JSX text nodes: >Text< on one line, without an expression in it.
      for (const m of line.matchAll(/>([^<>{}\n]{3,})</g)) {
        if (GERMAN.test(m[1]!)) report(m[1]!);
      }
    });
  }
  return out;
}

describe('Regel 14 — UI-Texte über i18n', () => {
  const findings = findLiterals();

  it('scans a plausible number of components (guards against a broken walker)', () => {
    expect(walk(SRC).length).toBeGreaterThan(100);
  });

  it('finds no German string literals outside t()', () => {
    const report = findings.map((f) => `${f.file}:${f.line}  ${f.text}`).join('\n');
    expect(findings, findings.length ? `\n${report}\n` : '').toHaveLength(0);
  });
});
