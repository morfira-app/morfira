// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  buildDiagnoseBundle,
  formatDiagnoseBundle,
  BUNDLE_TRACE_MAX,
  type DiagnoseBundleInput,
} from '../features/diagnose/bundle.js';
import type { TraceEntry } from '../stores/page-trace.js';
import type { ElementInspect, HiddenInfo } from '../stores/page-inspect.js';

/**
 * Guard for ADR 0142, **spike V5**: what may the diagnostics bundle v2 contain?
 *
 * The bundle leaves the product — it is pasted into a support ticket and (ADR 0146) handed to the
 * assistant. The promise is therefore not a check afterwards but the **design**:
 * an allowlist. This test pins it down, in both directions — what has to be in and
 * what must not be in. A new field of the trace appears only if someone deliberately adds it
 * here.
 */

const element: ElementInspect = {
  id: 42,
  ref: 'kundenliste',
  type: 'table',
  sourceType: 'sql',
  dataSource: { type: 'sql', query: 'SELECT * FROM app.kunde WHERE mail = ${params.MAIL}' },
  rowCount: 2,
  debug: {
    elementId: 42,
    elementType: 'table',
    text: 'SELECT * FROM app.kunde WHERE mail = $1',
    values: ['anna@example.com'],
    durationMs: 3200,
    rowCount: 2,
  },
  sourceParams: [],
  dependsOn: ['suchfeld'],
  dependents: ['detailkarte'],
  reloading: false,
  deferred: false,
};

const hidden = new Map<string, HiddenInfo>([
  ['detailkarte', { by: 'rule', reason: "status == 'offen' (ist: \"erledigt\")" }],
]);

/** A trace entry with a field the bundle does not know — it must not slip through. */
const trace: TraceEntry[] = [
  {
    id: 1,
    at: '2026-09-07T10:00:00.000Z',
    kind: 'api',
    ref: '/api/apps/:id/pages/:slug',
    detail: 'GET /api/apps/1/pages/home → 200',
    requestId: 'req-abc',
    durationMs: 120,
    status: 'ok',
  },
  {
    id: 2,
    at: '2026-09-07T10:00:01.000Z',
    kind: 'resolve',
    detail: 'Mail an anna@example.com gescheitert (192.0.2.10)',
    status: 'error',
    // A field that does not (yet) exist in the type — the case the allowlist protects against.
    geheim: 'Zeileninhalt Müller GmbH',
  } as unknown as TraceEntry,
];

function eingabe(overrides: Partial<DiagnoseBundleInput> = {}): DiagnoseBundleInput {
  return {
    generatedAt: '2026-09-07T10:00:02.000Z',
    isAdmin: true,
    page: { appId: 1, pageId: 7, slug: 'kunden' },
    elements: [element],
    hidden,
    trace,
    context: [{ scope: 'params', key: 'MAIL', value: 'anna@example.com' }],
    ...overrides,
  };
}

describe('V5 — die Allowlist des Bündels', () => {
  it('übernimmt nur die benannten Felder eines Spur-Eintrags', () => {
    const b = buildDiagnoseBundle(eingabe());
    expect(Object.keys(b.trace[1]!).sort()).toEqual(['at', 'detail', 'kind', 'status']);
    expect(JSON.stringify(b)).not.toContain('geheim');
    expect(JSON.stringify(b)).not.toContain('Müller GmbH');
  });

  it('redigiert freien Text — Adresse und IP überleben nicht', () => {
    const b = buildDiagnoseBundle(eingabe());
    expect(b.trace[1]!.detail).toContain('[email]');
    expect(b.trace[1]!.detail).toContain('[ip]');
    expect(b.trace[1]!.detail).not.toContain('anna@example.com');
  });

  it('trägt keine Datenzeilen — nur Anzahlen', () => {
    const b = buildDiagnoseBundle(eingabe());
    expect(b.elements[0]!.rows).toBe(2);
    expect(Object.keys(b.elements[0]!)).not.toContain('dataSource');
    expect(JSON.stringify(b)).not.toContain('SELECT * FROM app.kunde WHERE mail = ${params');
  });

  it('gibt den Anweisungstext **nur** an Admins (ADR 0028/0112)', () => {
    expect(buildDiagnoseBundle(eingabe()).elements[0]!.statement).toContain('SELECT');
    expect(buildDiagnoseBundle(eingabe({ isAdmin: false })).elements[0]!.statement).toBeUndefined();
  });

  it('nennt „versteckt durch" mit dem Grund', () => {
    const b = buildDiagnoseBundle(eingabe({ elements: [{ ...element, ref: 'detailkarte' }] }));
    expect(b.elements[0]!.hidden).toContain("status == 'offen'");
  });

  it('kappt die Spur auf die letzten Minuten statt die ganze Sitzung zu tragen', () => {
    const viele: TraceEntry[] = Array.from({ length: BUNDLE_TRACE_MAX + 40 }, (_, i) => ({
      id: i,
      at: '2026-09-07T10:00:00.000Z',
      kind: 'bus',
      detail: `e${i}`,
    }));
    const b = buildDiagnoseBundle(eingabe({ trace: viele }));
    expect(b.trace).toHaveLength(BUNDLE_TRACE_MAX);
    expect(b.trace[0]!.detail).toBe(`e${40}`);
  });

  it('redigiert auch den Zustand — dort stehen Parameterwerte', () => {
    const b = buildDiagnoseBundle(eingabe());
    expect(b.context[0]!.value).toBe('[email]');
  });
});

describe('das Bündel als Markdown', () => {
  it('nennt Seite, Elemente und Spur', () => {
    const text = formatDiagnoseBundle(buildDiagnoseBundle(eingabe()));
    expect(text).toContain('# Morfira Laufzeit-Diagnose');
    expect(text).toContain('`kunden`');
    expect(text).toContain('## Elemente');
    expect(text).toContain('kundenliste');
    expect(text).toContain('## Spur');
  });

  it('bleibt lesbar, wenn es nichts zu berichten gibt', () => {
    const text = formatDiagnoseBundle(
      buildDiagnoseBundle({
        generatedAt: '2026-09-07T10:00:02.000Z',
        isAdmin: true,
        elements: [],
        hidden: new Map(),
        trace: [],
        context: [],
      })
    );
    expect(text).toContain('_keine_');
    expect(text).toContain('_leer_');
  });
});
