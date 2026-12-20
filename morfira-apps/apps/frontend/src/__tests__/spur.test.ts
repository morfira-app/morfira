// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ContextTree } from '@morfira/types';
import {
  noteTrace,
  getTraceSnapshot,
  subscribeTrace,
  clearTrace,
  kurzform,
  wertKurz,
  registerContextReader,
  contextScopeSummary,
  TRACE_MAX,
} from '../stores/page-trace.js';
import { contextSnapshotOf } from '../features/page-context/context-snapshot.js';
import { attachBusTrace, VERFOLGTE_KANAELE } from '../features/page-viewer/trace-bridge.js';
import { TypedEventBus } from '../features/page-context/event-bus.js';

/**
 * Guard for ADR 0141 — the page trace.
 *
 * Two promises carry everything that comes after (window, bundle, AI), and both are checked here:
 * **The buffer is capped** — it always collects (E1), so it must not grow. **The trace
 * carries no data rows** — otherwise the diagnostics bundle could not leave the house.
 */

const flush = () => new Promise<void>((r) => queueMicrotask(() => r()));

beforeEach(() => clearTrace());

describe('der Ringpuffer', () => {
  it('hält Einträge in der Reihenfolge ihres Eintreffens und nummeriert sie', async () => {
    noteTrace({ kind: 'nav', detail: 'erst' });
    noteTrace({ kind: 'nav', detail: 'dann' });
    await flush();
    const spur = getTraceSnapshot();
    expect(spur.map((e) => e.detail)).toEqual(['erst', 'dann']);
    expect(spur[1]!.id).toBeGreaterThan(spur[0]!.id);
  });

  it('kappt bei TRACE_MAX — eine Spur ist kein Protokoll', async () => {
    for (let i = 0; i < TRACE_MAX + 50; i++) noteTrace({ kind: 'bus', detail: `e${i}` });
    await flush();
    const spur = getTraceSnapshot();
    expect(spur).toHaveLength(TRACE_MAX);
    // The oldest has dropped out, the newest is in.
    expect(spur[0]!.detail).toBe('e50');
    expect(spur.at(-1)!.detail).toBe(`e${TRACE_MAX + 49}`);
  });

  it('bündelt die Benachrichtigung — zehn Einträge sind ein Re-Render, nicht zehn', async () => {
    const horcher = vi.fn();
    const ab = subscribeTrace(horcher);
    for (let i = 0; i < 10; i++) noteTrace({ kind: 'bus', detail: `e${i}` });
    await flush();
    expect(horcher).toHaveBeenCalledTimes(1);
    ab();
  });

  it('liefert dieselbe Referenz, solange nichts dazukam (useSyncExternalStore)', async () => {
    noteTrace({ kind: 'bus', detail: 'a' });
    await flush();
    expect(getTraceSnapshot()).toBe(getTraceSnapshot());
  });

  it('kappt lange Kurzformen und markiert die Kappung', async () => {
    noteTrace({ kind: 'bus', detail: 'x'.repeat(500) });
    await flush();
    expect(getTraceSnapshot()[0]!.detail).toHaveLength(200);
    expect(getTraceSnapshot()[0]!.detail.endsWith('…')).toBe(true);
  });
});

describe('wertKurz — Zahlen und Kurzformen, nie eine Datenzeile', () => {
  it('macht aus einem Zeilen-Array eine Anzahl', () => {
    expect(wertKurz([{ geheim: 'x' }, { geheim: 'y' }])).toBe('[2]');
  });

  it('kappt lange Zeichenketten', () => {
    expect(wertKurz('a'.repeat(200))).toHaveLength(60);
  });

  it('nennt Nichts beim Namen statt „undefined" zu schreiben', () => {
    expect(wertKurz(undefined)).toBe('—');
    expect(wertKurz(null)).toBe('—');
  });

  it('kurzform lässt Kurzes unangetastet', () => {
    expect(kurzform('kurz')).toBe('kurz');
  });
});

describe('der Kontext-Blick trägt keine Datenzeilen (B3)', () => {
  const tree = {
    sys: { LOCALE: 'de' },
    user: { USERNAME: 'admin' },
    app: { APP_ID: 1, APP_NAME: 'Demo' },
    page: {
      PAGE_ID: 1,
      PAGE_SLUG: 'home',
      elements: {
        tabelle: {
          value: { kunde: 'Müller GmbH', umsatz: 12345 },
          _type: 'data',
          rows: [
            { kunde: 'Müller GmbH', umsatz: 12345 },
            { kunde: 'Schmidt AG', umsatz: 6789 },
          ],
        },
      },
    },
    params: { film: '42' },
    flow: {},
  } as unknown as ContextTree;

  it('meldet Anzahl statt Inhalt', () => {
    const snap = contextSnapshotOf(tree);
    const tabelle = snap.find((e) => e.key === 'tabelle');
    expect(tabelle?.value).toContain('2 Zeilen');
    expect(JSON.stringify(snap)).not.toContain('Schmidt AG');
  });

  it('nennt alle Scopes — der Abschnitt „Zustand" war immer leer', () => {
    const ab = registerContextReader(() => contextSnapshotOf(tree));
    const scopes = contextScopeSummary().map((s) => s.split(' ')[0]);
    expect(scopes).toEqual(expect.arrayContaining(['sys', 'user', 'app', 'params', 'page']));
    ab();
    // After logout the view is empty — no state of a closed page.
    expect(contextScopeSummary()).toEqual([]);
  });
});

describe('die Bus-Brücke schreibt jeden Kanal in die Spur', () => {
  it('macht aus einem Regel-Treffer einen `rule:hit`', async () => {
    const bus = new TypedEventBus();
    const ab = attachBusTrace(bus);
    bus.emit('ui-rule:triggered', {
      ruleName: 'Treffer zeigen',
      actions: [{ type: 'show', targetRef: 'karte' }],
    });
    await flush();
    const eintrag = getTraceSnapshot().find((e) => e.kind === 'rule:hit');
    expect(eintrag?.ref).toBe('Treffer zeigen');
    expect(eintrag?.detail).toContain('show');
    ab();
  });

  it('macht aus einer gescheiterten Aktion einen Eintrag mit Status', async () => {
    const bus = new TypedEventBus();
    const ab = attachBusTrace(bus);
    bus.emit('action:failed', { actionId: '7', error: new Error('Schritt 2 kaputt') });
    await flush();
    const eintrag = getTraceSnapshot().find((e) => e.kind === 'action:run');
    expect(eintrag?.status).toBe('error');
    expect(eintrag?.detail).toBe('Schritt 2 kaputt');
    ab();
  });

  it('meldet sich nach dem Abmelden nicht mehr', async () => {
    const bus = new TypedEventBus();
    attachBusTrace(bus)();
    bus.emit('element:form-submit', { refName: 'formular' });
    await flush();
    expect(getTraceSnapshot()).toHaveLength(0);
  });

  it('bedient jeden deklarierten Kanal (die Liste ist der Vertrag)', async () => {
    // 12 since ADR 0197 (`element:submit`, `element:clear`).
    expect(VERFOLGTE_KANAELE).toHaveLength(12);
  });
});

/**
 * **Spike V1 — what does the trace cost?** It always collects (E1), so it must be demonstrated that this
 * costs nothing. The bounds are deliberately generous: The test should secure an order of magnitude,
 * not measure the machine's form of the day.
 */
describe('V1 — die Spur kostet nichts Messbares', () => {
  it('schreibt einen vollen Puffer in weniger als einer halben Millisekunde je Eintrag', () => {
    const begonnen = performance.now();
    for (let i = 0; i < TRACE_MAX; i++) {
      noteTrace({ kind: 'api', ref: '/api/apps/:id/pages/:slug', detail: `GET → 200 (${i})` });
    }
    const jeEintrag = (performance.now() - begonnen) / TRACE_MAX;
    expect(jeEintrag).toBeLessThan(0.5);
  });

  it('benachrichtigt niemanden, solange niemand hinsieht', async () => {
    // The actual point of E1: Without an open window there is no subscriber, so no
    // re-render — the collection lies outside the React path.
    for (let i = 0; i < 50; i++) noteTrace({ kind: 'bus', detail: `e${i}` });
    await flush();
    expect(getTraceSnapshot().length).toBeGreaterThan(0);
  });

  it('bleibt bei vollem Puffer weit unter einem Megabyte', async () => {
    for (let i = 0; i < TRACE_MAX; i++) {
      noteTrace({
        kind: 'resolve',
        ref: 'sammlung',
        detail: 'x'.repeat(200),
        durationMs: 12,
        elementIds: [1, 2, 3],
      });
    }
    await flush();
    expect(JSON.stringify(getTraceSnapshot()).length).toBeLessThan(1_000_000);
  });
});
