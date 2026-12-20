import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { detectPii, PII_TYPES, type PiiType } from '../pii-erkennung.js';

/**
 * Guard for ADR 0186 (Core ADR-040): the TypeScript port of the PII detection passes **every** case
 * of the shared test file `shared/pii/erkennung-testfaelle.json` — the same file that Core's
 * `pii.py` runs against. Two detections without a shared check would drift apart (spike V5).
 *
 * The file sits at the suite root, outside `morfira-apps/`; CI checks out the whole repo, so the
 * path holds there as it does locally. If it is missing, even loading throws while the tests are
 * collected — a skipped guard would be none. And it must **trigger**: the `changes` job of CI starts
 * the Apps gate even for a change only to the cases (last test).
 */

interface Fall {
  id: string;
  text: string;
  types: PiiType[];
  expect: Array<{ type: PiiType; value: string }>;
  note?: string;
}

const SUITE_ROOT = resolve(import.meta.dirname, '../../../../..');
const FAELLE_DATEI = resolve(SUITE_ROOT, 'shared/pii/erkennung-testfaelle.json');
const CI_WORKFLOW = resolve(SUITE_ROOT, '.github/workflows/ci.yml');

const DATEN = JSON.parse(readFileSync(FAELLE_DATEI, 'utf8')) as {
  types: string[];
  cases: Fall[];
};

describe('gemeinsame PII-Testfälle (shared/pii)', () => {
  it('die Datei trägt Positiv- und Negativfälle mit eindeutigen Kennungen', () => {
    // Without this assertion the loop below would be pointlessly green on an empty list.
    const positiv = DATEN.cases.filter((f) => f.expect.length > 0);
    const negativ = DATEN.cases.filter((f) => f.expect.length === 0);
    expect(DATEN.cases.length).toBeGreaterThanOrEqual(60);
    expect(positiv.length).toBeGreaterThanOrEqual(30);
    expect(negativ.length).toBeGreaterThanOrEqual(30);
    const ids = DATEN.cases.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('Typen und Vorrang stimmen mit dem Port überein', () => {
    // The order is the precedence on overlap (IBAN before phone) — it too is a contract.
    expect([...PII_TYPES]).toEqual(DATEN.types);
  });

  it.each(DATEN.cases.map((f) => [f.id, f] as const))('Fall %s', (_id, fall) => {
    const gefunden = detectPii(fall.text, fall.types).map((m) => ({
      type: m.type,
      value: fall.text.slice(m.start, m.end),
    }));
    expect(gefunden, fall.note).toEqual(fall.expect);
  });
});

describe('der Wächter löst aus', () => {
  it('eine Änderung nur an shared/pii/ startet das Apps-Gate der CI', () => {
    // The `changes` job prints a `true`/`false` per part: names in the order of `emit()`,
    // patterns in the order of the `hit` calls (the same reading as Core's guard).
    const text = readFileSync(CI_WORKFLOW, 'utf8');
    const namen = [...text.matchAll(/echo "(\w+)=\$(\d)"/g)]
      .sort((a, b) => Number(a[2]) - Number(b[2]))
      .map((m) => m[1]);
    const muster = [...text.matchAll(/"\$\(hit '([^']+)'\)"/g)].map((m) => m[1] as string);
    expect(namen.length).toBeGreaterThanOrEqual(2);
    expect(muster).toHaveLength(namen.length);
    const apps = muster[namen.indexOf('apps')];
    expect(apps, 'Pfadfilter „apps“ nicht gefunden').toBeDefined();
    expect(new RegExp(apps as string).test('shared/pii/erkennung-testfaelle.json')).toBe(true);
  });
});
