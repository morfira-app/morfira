// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Guard for ADR 0140/0141, finding **B2**: no dead channel.
 *
 * Four of the ten bus channels were dead. `element:data-loaded` was **subscribed to** from two places
 * and emitted by none — the rule trigger `data_loaded` and the operator `row_count` were
 * thus ineffective, and an admin could build a rule that never fires without anything
 * warning them. `ui-rule:triggered`, `action:failed` (page bus), `element:error` and
 * `page:params-changed` had no listener.
 *
 * The test is deliberately a **source text check**: it is meant to also catch the case where someone
 * declares a new channel and then wires it up only halfway — which is exactly how the
 * four came about. A channel without both is either unfinished or superfluous.
 */

const SRC = resolve(process.cwd(), 'src');

function alleQuellen(dir: string, out: string[] = []): string[] {
  for (const eintrag of readdirSync(dir, { withFileTypes: true })) {
    const pfad = join(dir, eintrag.name);
    if (eintrag.isDirectory()) {
      if (eintrag.name === '__tests__') continue;
      alleQuellen(pfad, out);
    } else if (/\.tsx?$/.test(eintrag.name)) {
      out.push(pfad);
    }
  }
  return out;
}

const quelltext = alleQuellen(SRC)
  .map((p) => readFileSync(p, 'utf8'))
  .join('\n');

/** The declared channels from `PageEvents` — the type declaration is the truth. */
function deklarierteKanaele(): string[] {
  const datei = readFileSync(join(SRC, 'features/page-context/event-bus.ts'), 'utf8');
  const block = datei.slice(
    datei.indexOf('export interface PageEvents {'),
    datei.indexOf('export type EventHandler')
  );
  const treffer = [...block.matchAll(/^\s{2}'?([a-z:-]+)'?:/gm)].map((m) => m[1] ?? '');
  return [...new Set(treffer.filter(Boolean))];
}

describe('B2 — jeder deklarierte Bus-Kanal wird emittiert und gehört', () => {
  const kanaele = deklarierteKanaele();

  it('findet die Kanäle (Annahme des Tests intakt)', () => {
    expect(kanaele).toContain('element:data-loaded');
    expect(kanaele.length).toBeGreaterThanOrEqual(10);
  });

  it.each(kanaele)('%s wird irgendwo emittiert', (kanal) => {
    expect(quelltext.includes(`emit('${kanal}'`)).toBe(true);
  });

  it.each(kanaele)('%s hat mindestens einen Zuhörer', (kanal) => {
    expect(quelltext.includes(`.on('${kanal}'`)).toBe(true);
  });
});
