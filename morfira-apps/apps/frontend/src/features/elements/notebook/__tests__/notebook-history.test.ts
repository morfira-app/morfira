// ADR 0523: back and forward in the notebook — the pure model and the hook against the router's
// real history library (jsdom).
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { RouterHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  kannVor,
  kannZurueck,
  MAX_EINTRAEGE,
  merke,
  verlassen,
  verlaufLesen,
  type VerlaufEintrag,
} from '../notebook-history.js';
import { parentsOf, sectionTrail, type NotebookEntry } from '../notebook-model.js';

let history: RouterHistory | null = null;
vi.mock('@tanstack/react-router', async (orig) => {
  const echt = await orig<typeof import('@tanstack/react-router')>();
  return { ...echt, useRouter: () => ({ history }) };
});
const { createBrowserHistory } =
  await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
const { useNotebookHistory } = await import('../use-notebook-history.js');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A hook in a small component — the tests render without Testing Library. */
function renderHook<P extends object, R>(hook: (p: P) => R, opts: { initialProps: P }) {
  const result = { current: undefined as unknown as R };
  function Probe(p: P) {
    result.current = hook(p);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Probe, opts.initialProps)));
  return {
    result,
    rerender: (p: P) => act(() => root.render(createElement(Probe, p))),
    unmount: () => act(() => root.unmount()),
  };
}

const e = (note: string | null, section: string | null = null): VerlaufEintrag => ({
  note,
  section,
});

describe('notebook-history (rein)', () => {
  it('PUSH kappt den Vor-Zweig, Zurück/Vor fragen nur den Nachbarn', () => {
    let v = merke({}, 0, e('A'), 'LOAD');
    v = merke(v, 1, e('B'), 'PUSH');
    v = merke(v, 2, e('C'), 'PUSH');
    expect([kannZurueck(v, 2), kannVor(v, 2)]).toEqual([true, false]);
    expect([kannZurueck(v, 1), kannVor(v, 1)]).toEqual([true, true]);
    v = merke(v, 2, e('D'), 'PUSH');
    expect(v[2]?.note).toBe('D');
    v = merke(v, 1, e('X'), 'PUSH');
    expect(v[2]).toBeUndefined();
  });

  it('REPLACE/BACK ändern nur den eigenen Eintrag; Unverändertes bleibt dasselbe Objekt', () => {
    const v = merke(merke({}, 0, e('A'), 'LOAD'), 1, e('B'), 'PUSH');
    expect(merke(v, 0, e('A'), 'BACK')).toBe(v);
    const w = merke(v, 0, e('A', 'Kunden'), 'REPLACE');
    expect(w[0]).toEqual(e('A', 'Kunden'));
    expect(w[1]).toEqual(e('B'));
  });

  it('verlassen wirft alles hinter dem aktuellen Eintrag weg', () => {
    const v = { 0: e('A'), 1: e('B'), 2: e('C') };
    expect(Object.keys(verlassen(v, 0))).toEqual(['0']);
  });

  it('hält höchstens MAX_EINTRAEGE, die ältesten fallen', () => {
    let v = {};
    for (let i = 0; i < MAX_EINTRAEGE + 5; i++) v = merke(v, i, e(`n${i}`), 'PUSH');
    expect(Object.keys(v)).toHaveLength(MAX_EINTRAEGE);
    expect(kannZurueck(v, 5)).toBe(false);
  });

  it('verlaufLesen nimmt nur, was passt', () => {
    expect(verlaufLesen(null)).toEqual({});
    expect(verlaufLesen('kaputt')).toEqual({});
    expect(verlaufLesen('[1,2]')).toEqual({});
    expect(
      verlaufLesen(
        JSON.stringify({
          0: { note: 'A', section: null },
          1: { note: 3, section: null },
          x: { note: 'B', section: null },
          2: { note: null, section: 'K' },
        })
      )
    ).toEqual({ 0: e('A'), 2: e(null, 'K') });
  });
});

describe('Pfad im Seitenkopf (rein)', () => {
  const s = (id: string, indent = 0): NotebookEntry => ({
    id,
    title: id.toUpperCase(),
    folder: null,
    visibility: 'shared',
    owner: null,
    updatedAt: null,
    indent,
  });

  it('Elternseiten je Ebene, von außen nach innen', () => {
    const seiten = [s('a'), s('b', 1), s('c', 2), s('d', 1), s('e', 2), s('f')];
    expect(parentsOf(seiten, 'e')).toEqual([
      { id: 'a', title: 'A' },
      { id: 'd', title: 'D' },
    ]);
    expect(parentsOf(seiten, 'c').map((p) => p.id)).toEqual(['a', 'b']);
    expect(parentsOf(seiten, 'f')).toEqual([]);
    expect(parentsOf(seiten, 'fehlt')).toEqual([]);
  });

  it('Abschnittspfad als Glieder', () => {
    expect(sectionTrail('Kunden/Meier/2026')).toEqual([
      { path: 'Kunden', name: 'Kunden' },
      { path: 'Kunden/Meier', name: 'Meier' },
      { path: 'Kunden/Meier/2026', name: '2026' },
    ]);
    expect(sectionTrail(null)).toEqual([]);
  });
});

describe('useNotebookHistory gegen die echte Verlaufs-Bibliothek', () => {
  const NB = '/wissen/notizen';
  /** jsdom traverses asynchronously, the library writes a PUSH only one tick later. */
  const takt = () => act(() => new Promise((r) => setTimeout(r, 20)));
  const offen = () => new URL(history!.location.href, 'http://x').searchParams.get('note');

  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', `${NB}?note=A`);
    history = createBrowserHistory();
  });
  afterEach(() => history?.destroy());

  /** The element in miniature: reads the page from the address, remembers the section. */
  function element(start: { section: string | null } = { section: null }) {
    const zurueckGekehrt: VerlaufEintrag[] = [];
    const r = renderHook(
      (p: { note: string | null; section: string | null }) =>
        useNotebookHistory({
          elementId: 7,
          param: 'note',
          note: p.note,
          section: p.section,
          onReturn: (x) => zurueckGekehrt.push(x),
        }),
      { initialProps: { note: offen(), section: start.section } }
    );
    const folge = (section: string | null = null) => r.rerender({ note: offen(), section });
    return { r, folge, zurueckGekehrt };
  }

  it('Zurück, Vor, Abschnitt, Weiternavigieren, Neuladen', async () => {
    const el = element({ section: 'Kunden' });
    expect([el.r.result.current.canBack, el.r.result.current.canForward]).toEqual([false, false]);

    history!.push(`${NB}?note=B`);
    await takt();
    el.folge('Projekte');
    history!.push(`${NB}?note=C`);
    await takt();
    el.folge('Projekte');
    expect(el.r.result.current.canBack).toBe(true);

    act(() => el.r.result.current.back());
    await takt();
    expect(offen()).toBe('B');
    expect(el.zurueckGekehrt.at(-1)).toEqual({ note: 'B', section: 'Projekte' });
    el.folge('Projekte');
    expect([el.r.result.current.canBack, el.r.result.current.canForward]).toEqual([true, true]);

    act(() => el.r.result.current.back());
    await takt();
    expect(el.zurueckGekehrt.at(-1)).toEqual({ note: 'A', section: 'Kunden' });
    el.folge('Kunden');

    act(() => el.r.result.current.forward());
    await takt();
    el.folge('Projekte');
    history!.push(`${NB}?note=D`);
    await takt();
    el.folge('Projekte');
    expect([el.r.result.current.canBack, el.r.result.current.canForward]).toEqual([true, false]);

    // Reload: new element, label from the session storage
    el.r.unmount();
    history!.destroy();
    history = createBrowserHistory();
    const neu = element({ section: 'Projekte' });
    expect([neu.r.result.current.canBack, neu.r.result.current.canForward]).toEqual([true, false]);
    neu.r.unmount();
  });

  it('nach einem Ausflug auf eine andere Seite führt ← nicht aus dem Notizbuch', async () => {
    const el = element();
    history!.push(`${NB}?note=B`);
    await takt();
    el.folge();
    history!.push(`${NB}?note=C`);
    await takt();
    el.folge();
    // Back to A, then via a new entry onto another page of the app: the element
    // disappears, the browser discards B and C.
    act(() => el.r.result.current.back());
    await takt();
    el.folge();
    act(() => el.r.result.current.back());
    await takt();
    el.folge();
    el.r.unmount();
    history!.push('/wissen/suche');
    await takt();
    history!.push(`${NB}?note=E`);
    await takt();
    const wieder = element();
    // The entry before it is the search, not the old B.
    expect(wieder.r.result.current.canBack).toBe(false);
    wieder.r.unmount();
  });
});
