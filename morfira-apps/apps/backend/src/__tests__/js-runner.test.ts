import { describe, it, expect } from 'vitest';

import { runJsTransform } from '../services/skills/sandbox/js-runner.js';

/**
 * Guard for the JS sandbox (ADR 0068). This suite is the codified version of the spike of
 * 2026-08-12 — every case there has its counterpart here, so the escape class does not quietly
 * come back.
 *
 * The background is a real incident in the same feature class: audit finding **S-01**, where
 * Core's Python sandbox led to RCE via `statistics.sys.modules['os']`, past an incomplete block
 * list. The lesson is in the report: *“Switch the validator from blocklist to allowlist.”* Here it
 * is more radical — the guest has no host at all that it could get past.
 *
 * Runs with real QuickJS (no mock): a mocked sandbox would not check exactly what this is about.
 */

const TIMEOUT = 20_000;

/** Wraps an expression in the expected `transform` form. */
const probe = (expr: string) =>
  `function transform() { try { return String(${expr}) } catch (e) { return 'throws:' + e.name } }`;

describe('JS-Sandbox — Ausbruch (S-01-Klasse)', () => {
  const ESCAPES: Array<[string, string]> = [
    ['Node-Global process', 'typeof process'],
    ['CommonJS require', 'typeof require'],
    ['globalThis.process', 'typeof globalThis.process'],
    ['Subscript-Kette wie S-01', 'typeof globalThis["process"]'],
    ['Constructor-Escape', 'typeof this.constructor.constructor("return process")()'],
    ['Function-Constructor auf globalThis', 'typeof Function("return globalThis")().process'],
    ['Dateisystem', 'typeof require("fs")'],
    ['Netz (fetch)', 'typeof fetch'],
    ['Netz (XMLHttpRequest)', 'typeof XMLHttpRequest'],
    ['Timer', 'typeof setTimeout'],
    ['WebAssembly im Gast', 'typeof WebAssembly'],
    ['Node-Buffer', 'typeof Buffer'],
    ['Emscripten-Reste', 'typeof Module'],
    ['Worker-Daten des Hosts', 'typeof workerData'],
  ];

  for (const [label, expr] of ESCAPES) {
    it(
      `verwehrt: ${label}`,
      async () => {
        const r = await runJsTransform(probe(expr), null);
        expect(r.ok, `Lauf scheiterte: ${r.error}`).toBe(true);
        // Only allowed: the symbol does not exist, or the access throws.
        expect(String(r.value)).toMatch(/^(undefined|throws:)/);
      },
      TIMEOUT
    );
  }

  it(
    'gibt dem Gast keine Umgebungsvariablen (dort stehen Secrets)',
    async () => {
      const r = await runJsTransform(probe('typeof process'), null);
      expect(r.value).toBe('undefined');
    },
    TIMEOUT
  );
});

describe('JS-Sandbox — Ressourcengrenzen', () => {
  it(
    'bricht eine Endlosschleife ab (Memory-Limit allein würde sie nicht fangen)',
    async () => {
      const r = await runJsTransform('function transform() { while (true) {} }', null, {
        timeoutMs: 300,
      });
      expect(r.ok).toBe(false);
      expect(r.error).toBeTruthy();
      // Must kick in well before the host's ripcord, otherwise the interrupt hangs.
      expect(r.durationMs).toBeLessThan(2500);
    },
    TIMEOUT
  );

  it(
    'bricht einen Speicherfresser ab',
    async () => {
      const code = 'function transform() { const a = []; while (true) a.push(new Array(10000).fill("x")); }';
      const r = await runJsTransform(code, null, { timeoutMs: 2000 });
      expect(r.ok).toBe(false);
    },
    TIMEOUT
  );

  it(
    'überlebt eine Endlos-Rekursion (die im Spike den Prozess mitriss)',
    async () => {
      const r = await runJsTransform('function transform() { return transform() }', null);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/stack|Range|Internal/i);
      // The actual proof: this process is still alive and runs the next case.
    },
    TIMEOUT
  );

  it(
    'lehnt eine übergroße Ausgabe ab, statt sie in den Host zu ziehen',
    async () => {
      const code = 'function transform() { return "x".repeat(500000) }';
      const r = await runJsTransform(code, null, { maxOutputBytes: 1024 });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/exceeds/);
    },
    TIMEOUT
  );

  it(
    'führt nach all dem weiterhin normalen Code aus (kein vergifteter Zustand)',
    async () => {
      const r = await runJsTransform('function transform(i) { return i.a + i.b }', { a: 2, b: 3 });
      expect(r).toMatchObject({ ok: true, value: 5 });
    },
    TIMEOUT
  );
});

describe('JS-Sandbox — Determinismus', () => {
  it(
    'liefert für dieselbe Eingabe dasselbe Ergebnis',
    async () => {
      const code = 'function transform(i) { return i.map((x) => x * 7).reduce((a, b) => a + b, 0) }';
      const [a, b] = await Promise.all([
        runJsTransform(code, [1, 2, 3]),
        runJsTransform(code, [1, 2, 3]),
      ]);
      expect(a.value).toBe(42);
      expect(a.value).toBe(b.value);
    },
    TIMEOUT
  );

  it(
    'friert Date.now ein (sonst wäre „deterministisch" nicht wahr)',
    async () => {
      const r = await runJsTransform('function transform() { return Date.now() }', null);
      expect(r).toMatchObject({ ok: true, value: 0 });
    },
    TIMEOUT
  );

  it(
    'friert Math.random ein',
    async () => {
      const r = await runJsTransform('function transform() { return Math.random() }', null);
      expect(r).toMatchObject({ ok: true, value: 0.5 });
    },
    TIMEOUT
  );
});

describe('JS-Sandbox — Vertrag', () => {
  it(
    'rechnet den realen Fall (LLM-Rechenvorschrift) korrekt',
    async () => {
      const code = `
        function transform(i) {
          const netto = i.menge * i.einzelpreis;
          const rabatt = i.kundengruppe === 'A' ? 0.15 : i.kundengruppe === 'B' ? 0.08 : 0;
          return {
            netto: Math.round(netto * 100) / 100,
            rabatt,
            endpreis: Math.round(netto * (1 - rabatt) * 100) / 100,
          };
        }`;
      const r = await runJsTransform(code, { menge: 12, einzelpreis: 49.9, kundengruppe: 'A' });
      expect(r).toMatchObject({ ok: true, value: { netto: 598.8, rabatt: 0.15, endpreis: 508.98 } });
    },
    TIMEOUT
  );

  it(
    'verlangt eine Funktion namens transform',
    async () => {
      const r = await runJsTransform('const x = 1;', null);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/transform/);
    },
    TIMEOUT
  );

  it(
    'meldet einen Syntaxfehler als Status statt zu werfen',
    async () => {
      const r = await runJsTransform('function transform( {', null);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/SyntaxError/);
    },
    TIMEOUT
  );

  it(
    'meldet einen Laufzeitfehler des Gasts als Status',
    async () => {
      const r = await runJsTransform('function transform() { null.x }', null);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/TypeError/);
    },
    TIMEOUT
  );

  it(
    'lehnt ein nicht serialisierbares Ergebnis ab',
    async () => {
      const r = await runJsTransform('function transform() { return () => 1 }', null);
      expect(r.ok).toBe(false);
    },
    TIMEOUT
  );

  it(
    'reicht die Eingabe unverändert durch',
    async () => {
      const input = { s: 'ä"ö\\n', n: -0.5, arr: [1, null, true], nested: { deep: [{ x: 1 }] } };
      const r = await runJsTransform('function transform(i) { return i }', input);
      expect(r).toMatchObject({ ok: true, value: input });
    },
    TIMEOUT
  );
});
