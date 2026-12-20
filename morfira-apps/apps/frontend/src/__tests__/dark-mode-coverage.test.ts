// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard for **rule 19b** (dark mode throughout): no light surface without a dark counterpart.
 *
 * What is checked is the case that disturbs most in dark mode and slips through most easily: a
 * light **surface** background (`bg-white`, `bg-*-50/100`) without a matching `dark:` counterpart.
 * Text colors and borders are left out — there the hit rate is poor and the effect
 * minor.
 *
 * The comparison is **modifier-exact**: `hover:bg-gray-100` requires `dark:hover:bg-…`, not
 * just any `dark:bg-…` in the same attribute. An earlier, coarser version of this check
 * reported 108 places, almost all of which were styled correctly — a guard with that
 * false-alarm rate is ignored after two days.
 *
 * Exceptions are in `docs/DARK-MODE.md` **with a reason** and here as a list. They are not a
 * drawer for things forgotten: all entries show paper (the PDF preview of the report editor,
 * the notice for printing), and paper is white, regardless of color scheme.
 */

const SRC = resolve(process.cwd(), 'src');

/** Deliberately light files — reason in `docs/DARK-MODE.md`, section “Dokumentierte Ausnahmen” (documented exceptions). */
const EXCEPTIONS = [
  'features/admin/report-builder/ReportCanvas.tsx',
  'features/admin/report-builder/ReportBlockView.tsx',
  // The notice “Diesem Server vertrauen” (trust this server; ADR 0584) is a sheet for printing.
  'features/admin/WurzelAushang.tsx',
];

/** Light surface utilities, optionally with a state modifier. */
const LIGHT_SURFACE =
  /^(?:(hover|focus|active|group-hover):)?bg-(?:white|gray-50|gray-100|blue-50|amber-50|violet-50|emerald-50|red-50|green-50|yellow-50)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__') continue;
      walk(full, out);
    } else if (entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

interface Finding {
  file: string;
  line: number;
  utility: string;
}

function findMissingDark(): Finding[] {
  const out: Finding[] = [];
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file);
    if (EXCEPTIONS.includes(rel)) continue;
    const src = readFileSync(file, 'utf8');
    for (const attr of src.matchAll(/className="([^"]{10,})"/g)) {
      const classes = attr[1]!.split(/\s+/);
      for (const cls of classes) {
        const m = cls.match(LIGHT_SURFACE);
        if (!m) continue;
        const needed = m[1] ? `dark:${m[1]}:bg-` : 'dark:bg-';
        if (classes.some((c) => c.startsWith(needed))) continue;
        out.push({
          file: rel,
          line: src.slice(0, attr.index).split('\n').length,
          utility: cls,
        });
      }
    }
  }
  return out;
}

/**
 * Canonical light/dark pairs for which a token exists (`index.css`, ADR 0091). Whoever writes them by hand
 * gets the mapping right a few times and then no longer — exactly that is how the three
 * grays for the same role arose that ADR 0098 cleaned up in the administration pages.
 */
const HANDPAARE: [string, string, string][] = [
  ['bg-white', 'dark:bg-gray-800', 'bg-surface'],
  ['bg-gray-50', 'dark:bg-gray-900', 'bg-surface-sunken'],
  ['bg-gray-100', 'dark:bg-gray-700', 'bg-surface-muted'],
  ['text-gray-900', 'dark:text-gray-100', 'text-content'],
  ['text-gray-700', 'dark:text-gray-200', 'text-content-strong'],
  ['text-gray-600', 'dark:text-gray-300', 'text-content-muted'],
  ['text-gray-500', 'dark:text-gray-400', 'text-content-subtle'],
  ['text-gray-400', 'dark:text-gray-500', 'text-content-faint'],
  ['border-gray-200', 'dark:border-gray-700', 'border-edge'],
  ['border-gray-300', 'dark:border-gray-600', 'border-edge-strong'],
];

/**
 * Already migrated area: the administration pages (ADR 0098). The four editors and the rest of the
 * application are follow-up work — a guard that reports 300 hits on the first day gets
 * switched off, not heeded.
 */
const MIGRIERT = /^features\/admin\//;
const NICHT_MIGRIERT =
  /(flow-builder|report-builder|template-gallery|action-step-fields|workflow-step-fields|report-block-fields|BuilderShell|ManagerBar|StepFields\.tsx|ReportBlockFields\.tsx)/;

function findHandPairs(): Finding[] {
  const out: Finding[] = [];
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file);
    if (!MIGRIERT.test(rel) || NICHT_MIGRIERT.test(rel)) continue;
    const src = readFileSync(file, 'utf8');
    src.split('\n').forEach((zeile, i) => {
      for (const [hell, dunkel, token] of HANDPAARE) {
        const wort = (c: string) => new RegExp(`(^|[\\s'"\`])${c}([\\s'"\`]|$)`).test(zeile);
        if (wort(hell) && wort(dunkel)) {
          out.push({ file: rel, line: i + 1, utility: `${hell} ${dunkel} ⇒ ${token}` });
        }
      }
    });
  }
  return out;
}

describe('Token-Schicht statt Handpaar in den Verwaltungsseiten (ADR 0091/0098)', () => {
  it('sieht die migrierten Dateien überhaupt (sonst prüft der Wächter nichts)', () => {
    const dateien = walk(SRC)
      .map((f) => relative(SRC, f))
      .filter((f) => MIGRIERT.test(f) && !NICHT_MIGRIERT.test(f));
    expect(dateien.length).toBeGreaterThan(40);
  });

  it('schreibt kein kanonisches Hell/Dunkel-Paar mehr von Hand', () => {
    const findings = findHandPairs();
    const report = findings.map((f) => `${f.file}:${f.line}  ${f.utility}`).join('\n');
    expect(findings, findings.length ? `\n${report}\n` : '').toHaveLength(0);
  });
});

describe('Regel 19b — Dark-Mode-Abdeckung', () => {
  it('scans a plausible number of components (guards against a broken walker)', () => {
    expect(walk(SRC).length).toBeGreaterThan(100);
  });

  it('leaves no light surface without a dark counterpart', () => {
    const findings = findMissingDark();
    const report = findings.map((f) => `${f.file}:${f.line}  ${f.utility}`).join('\n');
    expect(findings, findings.length ? `\n${report}\n` : '').toHaveLength(0);
  });

  it('keeps the exception list honest — every entry must still exist', () => {
    // An exception for a deleted file would otherwise silently hide a new gap of the same name.
    const files = walk(SRC).map((f) => relative(SRC, f));
    for (const ex of EXCEPTIONS) expect(files, `verwaiste Ausnahme: ${ex}`).toContain(ex);
  });
});
