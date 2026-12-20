// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard for rule 19d: the platform's confirmation prompt is `useConfirm()`, not the native
 * `window.confirm`.
 *
 * The native window is not a design detail: it ignores dark mode and branding, shows the
 * origin URL instead of a statement, can in Chrome be suppressed permanently after being triggered several times
 * (“Prevent this page from creating additional dialogs”) — and blocks the
 * renderer thread while doing so. A prompt that the browser hides is no longer a prompt.
 *
 * The source text is checked, not the runtime: the test cannot know whether a call
 * is reachable, but it prevents the next delete button from bypassing it again.
 */

const SRC = resolve(process.cwd(), 'src');

/** `window.confirm(…)` — allowed nowhere, not even in files with `useConfirm`. */
const WINDOW_CONFIRM = /\bwindow\s*\.\s*confirm\s*\(/;

/**
 * Bare `confirm(…)`. In files that obtain `useConfirm`, that is the local variable from
 * the hook — legitimate there. Everywhere else it is the global `window.confirm`.
 */
const BARE_CONFIRM = /(?<![.\w$])confirm\s*\(/;

/** Files that form the standard themselves. */
const ALLOWED = ['features/shared/ConfirmProvider.tsx', 'features/shared/ConfirmDialog.tsx'];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__') continue;
      walk(full, out);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/** Remove comments — there the name may appear in explanations. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('Sicherheitsabfrage im Frontend (Regel 19d)', () => {
  const files = walk(SRC);

  it('scans a plausible number of sources (guards against a broken walker)', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it('ruft nirgends window.confirm auf — die Abfrage läuft über useConfirm()', () => {
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file);
      stripComments(readFileSync(file, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (WINDOW_CONFIRM.test(line)) hits.push(`${rel}:${i + 1}  ${line.trim().slice(0, 70)}`);
        });
    }
    expect(hits, hits.length ? `\n${hits.join('\n')}\n→ stattdessen: useConfirm()\n` : '').toEqual(
      []
    );
  });

  it('nutzt ein nacktes confirm() nur dort, wo es der Hook ist', () => {
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file);
      if (ALLOWED.includes(rel)) continue;
      const src = stripComments(readFileSync(file, 'utf8'));
      if (src.includes('useConfirm')) continue; // local variable from the hook
      src.split('\n').forEach((line, i) => {
        if (BARE_CONFIRM.test(line)) hits.push(`${rel}:${i + 1}  ${line.trim().slice(0, 70)}`);
      });
    }
    expect(
      hits,
      hits.length ? `\n${hits.join('\n')}\n→ useConfirm() aus features/shared beziehen\n` : ''
    ).toEqual([]);
  });

  it('keeps the allow-list honest — every entry must still exist', () => {
    const rels = files.map((f) => relative(SRC, f));
    for (const a of ALLOWED) expect(rels, `verwaiste Ausnahme: ${a}`).toContain(a);
  });
});
