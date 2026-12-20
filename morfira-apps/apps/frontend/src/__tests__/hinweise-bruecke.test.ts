// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { hinweiseFuerSeite } from '../features/diagnose/hinweise.js';
import { setHidden } from '../stores/page-inspect.js';
import type { PageInspect } from '../stores/page-inspect.js';
import type { TraceEntry } from '../stores/page-trace.js';

/**
 * Guard for ADR 0145 — the **bridge** between viewer state and the pure rules.
 *
 * The rules themselves are tested in the shared package. Here it is about the mapping, and that is
 * the quieter source of errors: a hint that does not trigger because a field did not arrive looks
 * exactly like a rule that rightly stays silent.
 */

function seite(over: Partial<PageInspect> = {}): PageInspect {
  return {
    appId: 1,
    pageId: 7,
    pageSlug: 'kunden',
    params: {},
    rules: [],
    elements: [
      {
        id: 1,
        ref: 'liste',
        type: 'table',
        sourceType: 'sql',
        rowCount: 0,
        sourceParams: ['FILM'],
        dependsOn: [],
        dependents: [],
        reloading: false,
        deferred: false,
      },
    ],
    ...over,
  };
}

beforeEach(() => setHidden('liste', null));

describe('hinweiseFuerSeite', () => {
  it('ohne Seite gibt es nichts zu melden', () => {
    expect(hinweiseFuerSeite(null, [])).toEqual([]);
  });

  it('reicht Parameter und Quellen-Parameter durch — sonst bliebe „leer, weil fehlt" stumm', () => {
    const h = hinweiseFuerSeite(seite(), []);
    expect(h.map((x) => x.code)).toContain('quelle-leer-parameter');
  });

  it('schweigt, sobald der Parameter gesetzt ist', () => {
    expect(hinweiseFuerSeite(seite({ params: { FILM: '42' } }), [])).toEqual([]);
  });

  it('holt den Versteckt-Grund aus dem Inspect-Store', () => {
    setHidden('liste', { by: 'rule', reason: "status == 'offen' (ist: \"x\")" });
    const h = hinweiseFuerSeite(seite({ params: { FILM: '1' } }), []);
    expect(h[0]?.code).toBe('element-versteckt');
    expect(String(h[0]?.messageParams?.['grund'])).toContain('status');
  });

  it('reicht die Regeln mit ihrem Auslöser durch', () => {
    const h = hinweiseFuerSeite(
      seite({ params: { FILM: '1' }, rules: [{ name: 'R', trigger: 'data_loaded' }] }),
      []
    );
    expect(h[0]?.code).toBe('regel-ohne-treffer');
    expect(h[0]?.messageParams?.['ausloeser']).toBe('data_loaded');
  });

  it('reicht die Spur durch — ein Client-Fehler kommt an', () => {
    const spur: TraceEntry[] = [
      {
        id: 1,
        at: '2026-09-07T10:00:00Z',
        kind: 'error',
        ref: 'karte',
        detail: 'x is not a function',
      },
    ];
    const h = hinweiseFuerSeite(seite({ params: { FILM: '1' } }), spur);
    expect(h[0]?.code).toBe('client-fehler');
    expect(h[0]?.ref).toBe('karte');
  });

  it('nimmt die Schwelle des Betreibers, wenn sie übergeben wird', () => {
    const mitDauer = seite({
      params: { FILM: '1' },
      elements: [
        {
          ...seite().elements[0]!,
          rowCount: 3,
          debug: {
            elementId: 1,
            elementType: 'table',
            text: 'SELECT 1',
            values: [],
            durationMs: 2500,
          },
        },
      ],
    });
    expect(hinweiseFuerSeite(mitDauer, [], 2000).map((h) => h.code)).toEqual(['langsam']);
    expect(hinweiseFuerSeite(mitDauer, [], 5000)).toEqual([]);
  });
});
