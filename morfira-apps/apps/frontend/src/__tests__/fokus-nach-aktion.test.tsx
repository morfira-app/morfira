import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { PageContextState } from '../features/page-context/page-context-state.js';
import { TypedEventBus } from '../features/page-context/event-bus.js';
import { fokussiereElement } from '../features/page-viewer/fokus.js';
import { resolveActionForRow } from '../features/elements/table/table-actions.js';

/**
 * ADR 0372 — focus after an action. On the page “Bücher” (books), after “Buch speichern” (save book) the
 * cursor was supposed to be back in the scan field; nobody could set it. `focusRef` on the button and the
 * UI rule `focus` use the same type-independent helper.
 */

const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock } }));

const { executeElementAction } = await import('../features/elements/element-action.js');
const { applyAction } = await import('../features/page-viewer/UiRulesEngine.js');

/** An element as `ElementWrapper` draws it: shell with `data-ref`, label, field. */
function feld(ref: string, inhalt = '<label>ISBN</label><input />'): HTMLElement {
  const huelle = document.createElement('div');
  huelle.setAttribute('data-ref', ref);
  huelle.innerHTML = inhalt;
  document.body.appendChild(huelle);
  return huelle;
}

function kontext() {
  const bus = new TypedEventBus();
  const emit = vi.spyOn(bus, 'emit');
  const ctx = {
    bus,
    resolve: (s: string) => s,
    register: vi.fn(),
    getTree: () => ({ app: { APP_ID: 1 }, page: { PAGE_ID: 1, elements: {} }, params: {} }),
  } as unknown as PageContextState;
  return { ctx, emit };
}

const naechsterTakt = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => postMock.mockReset());
afterEach(() => {
  document.body.innerHTML = '';
});

describe('fokussiereElement', () => {
  it('setzt den Cursor ins Eingabefeld, nicht auf die Beschriftung', () => {
    const huelle = feld('isbn_scan');
    expect(fokussiereElement('isbn_scan')).toBe(true);
    expect(document.activeElement).toBe(huelle.querySelector('input'));
  });

  it('nimmt das erste Eingabe-Steuerelement vor einem Knopf, sonst den Knopf', () => {
    const mitBeidem = feld('a', '<button>x</button><select><option>1</option></select>');
    fokussiereElement('a');
    expect(document.activeElement).toBe(mitBeidem.querySelector('select'));
    const nurKnopf = feld('b', '<button>Los</button>');
    fokussiereElement('b');
    expect(document.activeElement).toBe(nurKnopf.querySelector('button'));
  });

  it('überspringt Gesperrtes und Verstecktes', () => {
    const huelle = feld('c', '<input type="hidden" /><input disabled /><textarea></textarea>');
    fokussiereElement('c');
    expect(document.activeElement).toBe(huelle.querySelector('textarea'));
  });

  it('tut nichts bei unbekanntem Namen (etwa in einem nicht gezeigten Reiter) oder einem Selektor', () => {
    feld('isbn_scan');
    expect(fokussiereElement('gibt_es_nicht')).toBe(false);
    expect(fokussiereElement('x"], body, [data-ref="isbn_scan')).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });
});

describe('focusRef nach einer Aktion', () => {
  it('setzt den Cursor nach Erfolg — nach dem Leeren', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'success', events: [], vars: {} } });
    const huelle = feld('isbn_scan');
    const input = huelle.querySelector('input')!;
    const fokus = vi.spyOn(input, 'focus');
    const { ctx, emit } = kontext();
    await executeElementAction(
      { type: 'run_action', actionId: 7, clearRefs: 'isbn_scan', focusRef: 'isbn_scan' },
      { ctx, navigate: vi.fn() }
    );
    await naechsterTakt();
    expect(document.activeElement).toBe(input);
    const leeren =
      emit.mock.invocationCallOrder[emit.mock.calls.findIndex(([k]) => k === 'element:clear')]!;
    expect(fokus.mock.invocationCallOrder[0]!).toBeGreaterThan(leeren);
  });

  it('lässt den Cursor nach einem gescheiterten Lauf, wo er ist', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'error', error: 'x', events: [] } });
    const input = feld('isbn_scan').querySelector('input')!;
    const { ctx } = kontext();
    await executeElementAction(
      { type: 'run_action', actionId: 7, focusRef: 'isbn_scan' },
      { ctx, navigate: vi.fn() }
    );
    await naechsterTakt();
    expect(document.activeElement).not.toBe(input);
  });

  it('Zeilenaktionen der Tabelle reichen focusRef durch', () => {
    const { action } = resolveActionForRow(
      { type: 'run_action', actionId: 7, focusRef: 'suche' },
      { id: 1 }
    );
    expect(action.focusRef).toBe('suche');
  });
});

describe('UI-Regel focus', () => {
  const lauf = (matched: boolean) =>
    applyAction(
      { type: 'focus', targetRef: 'isbn_scan' },
      matched,
      {} as never,
      vi.fn(),
      vi.fn(),
      vi.fn() as never,
      {},
      vi.fn(),
      'Scanfeld'
    );

  it('setzt den Cursor, wenn die Regel greift — sonst nicht', () => {
    const input = feld('isbn_scan').querySelector('input')!;
    lauf(false);
    expect(document.activeElement).not.toBe(input);
    lauf(true);
    expect(document.activeElement).toBe(input);
  });
});
