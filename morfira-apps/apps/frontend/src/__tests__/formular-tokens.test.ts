// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { FORMULAR_TOKENS } from '../features/elements/record-form/formular-optik.js';

/**
 * GUARD for ADR 0485 — the form's tokens (subheading). As with the section card
 * (ADR 0479): every token has a consumer, all read it with the fallback of the “sachlich” (plain) style, and
 * nobody sets it in the source — it is set later on the app wrapper (AP 2.4).
 */
const SRC = resolve(process.cwd(), 'src');
function dateien(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      out.push(...dateien(p));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const QUELLEN = dateien(SRC).map((p) => ({ p, text: readFileSync(p, 'utf-8') }));
const alsKlasse = (wert: string) => wert.replace(/ /g, '_');

describe('Tokens des Formulars', () => {
  it('jedes Token hat einen Abnehmer — mit dem Rückfall des Stils „sachlich“', () => {
    for (const { name, rueckfall } of FORMULAR_TOKENS) {
      const lesen = `var(${name},${alsKlasse(rueckfall)})`;
      expect(
        QUELLEN.some((q) => q.text.includes(lesen)),
        `${name}: niemand liest ${lesen}`
      ).toBe(true);
    }
  });

  it('niemand liest ein Token mit einem anderen Rückfall oder setzt es', () => {
    const falsch: string[] = [];
    for (const { name, rueckfall } of FORMULAR_TOKENS) {
      const soll = `var(${name},${alsKlasse(rueckfall)})`;
      for (const q of QUELLEN) {
        // Every reading site must start exactly with the target (nested `var()` included).
        for (
          let i = q.text.indexOf(`var(${name}`);
          i >= 0;
          i = q.text.indexOf(`var(${name}`, i + 1)
        ) {
          if (!q.text.startsWith(soll, i))
            falsch.push(`${relative(SRC, q.p)}: ${q.text.slice(i, i + soll.length + 10)}`);
        }
        if (
          new RegExp(`['"\`]${name}['"\`]\\s*:|${name}\\s*:`).test(
            q.text.replace(/name: '--[^']+'/g, '')
          )
        )
          falsch.push(`${relative(SRC, q.p)} setzt ${name}`);
      }
    }
    expect(falsch).toEqual([]);
  });
});
