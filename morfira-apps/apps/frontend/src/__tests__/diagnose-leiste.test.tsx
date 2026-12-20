import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
import '../lib/i18n.js';
import { useInspectStore } from '../stores/inspect-store.js';
import { clearTrace, noteTrace } from '../stores/page-trace.js';
import {
  HOEHE_MAX_VH,
  HOEHE_MIN_VH,
  HOEHE_STANDARD_VH,
  LEISTE_PX,
  begrenzeHoehe,
  belegteLaenge,
  belegtePixel,
  hoeheAusZeiger,
  leseHoehe,
  speichereHoehe,
} from '../stores/diagnose-schublade.js';

/**
 * Guard for ADR 0188: the diagnostics drawer starts **collapsed**.
 *
 * Whoever switched on inspection for the gears had 42 vh of the page covered every time — and
 * the page did not account for it: the last third was unreachable with the window open. Now
 * switching on shows only a bar with counters; expanding, dragging and the reserved space
 * share one calculation (`diagnose-schublade.ts`). This test pins down both: the behavior
 * of the drawer and the calculation that shell and element view read.
 */

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));

const { default: DiagnosePanel } = await import('../features/diagnose/DiagnosePanel.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const panel = () => container.querySelector<HTMLElement>('[data-testid="diagnose-panel"]');
const toggle = () => container.querySelector<HTMLButtonElement>('[data-testid="diagnose-toggle"]');
const tablist = () => container.querySelector('[role="tablist"]');
const griff = () => container.querySelector<HTMLElement>('[data-testid="diagnose-resize"]');

function mount() {
  act(() => root.render(createElement(DiagnosePanel)));
}

beforeEach(() => {
  localStorage.clear();
  clearTrace();
  useInspectStore.setState({
    enabled: false,
    panelOpen: true,
    panelExpanded: false,
    panelHeightVh: HOEHE_STANDARD_VH,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearTrace();
});

describe('die Schublade startet eingeklappt', () => {
  it('das Einschalten der Inspektion zeigt nur die Leiste', () => {
    act(() => useInspectStore.getState().toggle());
    mount();

    expect(panel()?.dataset['expanded']).toBe('false');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
    expect(tablist()).toBeNull();
    expect(griff()).toBeNull();
  });

  it('ein Klick auf die Leiste klappt auf — mit Reitern und Griff —, ein zweiter wieder zu', () => {
    mount();
    act(() => toggle()?.click());

    expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
    expect(tablist()).not.toBeNull();
    expect(griff()).not.toBeNull();
    expect(panel()?.style.height).toBe(`${HOEHE_STANDARD_VH}vh`);

    act(() => toggle()?.click());
    expect(tablist()).toBeNull();
  });

  it('aus- und wieder einschalten klappt wieder zu, auch wenn vorher offen', () => {
    useInspectStore.setState({ enabled: true, panelExpanded: true });
    act(() => useInspectStore.getState().toggle());
    act(() => useInspectStore.getState().toggle());

    expect(useInspectStore.getState()).toMatchObject({
      enabled: true,
      panelOpen: true,
      panelExpanded: false,
    });
  });

  it('die Leiste zählt Fehler der Spur — sie sagt, ob sich das Aufklappen lohnt', async () => {
    mount();
    expect(container.querySelector('[data-testid="diagnose-count-errors"]')).toBeNull();

    // The trace notifies batched via microtask — hence the asynchronous `act`.
    await act(async () => {
      noteTrace({ kind: 'api', detail: 'GET /x', status: 'error' });
      noteTrace({ kind: 'api', detail: 'GET /y', status: 'ok' });
    });

    expect(container.querySelector('[data-testid="diagnose-count-errors"]')?.textContent).toBe('1');
  });
});

describe('die Höhe der offenen Schublade', () => {
  it('lässt sich mit den Pfeiltasten am Griff ändern und wird gemerkt', () => {
    useInspectStore.setState({ panelExpanded: true });
    mount();

    act(() => {
      griff()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });

    expect(useInspectStore.getState().panelHeightVh).toBe(HOEHE_STANDARD_VH + 5);
    expect(panel()?.style.height).toBe(`${HOEHE_STANDARD_VH + 5}vh`);
    expect(leseHoehe()).toBe(HOEHE_STANDARD_VH + 5);
  });

  it('bleibt in ihren Grenzen', () => {
    useInspectStore.getState().setPanelHeightVh(5);
    expect(useInspectStore.getState().panelHeightVh).toBe(HOEHE_MIN_VH);
    useInspectStore.getState().setPanelHeightVh(99);
    expect(useInspectStore.getState().panelHeightVh).toBe(HOEHE_MAX_VH);
  });
});

describe('die Rechnung, die Shell und Element-Blick lesen', () => {
  const zu = { sichtbar: true, aufgeklappt: false, hoeheVh: 50 };
  const offen = { sichtbar: true, aufgeklappt: true, hoeheVh: 50 };
  const weg = { sichtbar: false, aufgeklappt: true, hoeheVh: 50 };

  it('belegt nichts, eine Leiste oder die gezogene Höhe', () => {
    expect(belegtePixel(weg, 1000)).toBe(0);
    expect(belegtePixel(zu, 1000)).toBe(LEISTE_PX);
    expect(belegtePixel(offen, 1000)).toBe(500);

    expect(belegteLaenge(weg)).toBeNull();
    expect(belegteLaenge(zu)).toBe(`${LEISTE_PX}px`);
    expect(belegteLaenge(offen)).toBe('50vh');
  });

  it('rechnet die Zeigerposition in vh um und begrenzt sie', () => {
    expect(hoeheAusZeiger(600, 1000)).toBe(40);
    expect(hoeheAusZeiger(990, 1000)).toBe(HOEHE_MIN_VH);
    expect(hoeheAusZeiger(0, 1000)).toBe(HOEHE_MAX_VH);
    expect(begrenzeHoehe(Number.NaN)).toBe(HOEHE_STANDARD_VH);
  });

  it('liest aus dem Speicher nur Brauchbares', () => {
    expect(leseHoehe()).toBe(HOEHE_STANDARD_VH);
    speichereHoehe(63);
    expect(leseHoehe()).toBe(63);
    localStorage.setItem('morfira.diagnose.hoehe', 'kaputt');
    expect(leseHoehe()).toBe(HOEHE_STANDARD_VH);
  });
});
