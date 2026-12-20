import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const getBlob = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { getBlob } }));

// The token resolver deliberately leaves an unresolvable reference standing (`: _match`) — exactly that
// is reproduced here: as long as `tmdb` has published no rows, the placeholder stays.
const aufgeloeste = new Map<string, string>();
vi.mock('../features/page-context/use-element-value.js', () => ({
  useResolvedTemplate: (roh: string) => aufgeloeste.get(roh) ?? roh,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const { default: ImageElement } = await import('../features/elements/image/ImageElement.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const bild = (config: Record<string, unknown>, initialData: unknown[] = []) =>
  createElement(ImageElement, {
    element: { id: 1, ref_name: 'poster', element_type: 'image', config },
    initialData,
    appId: 203,
  } as never);

/**
 * ADR 0131 — the case from the production instance. The poster gets its path from the TMDb card
 * (`${page.elements.tmdb.value.poster_path}`); that is an `api` source and is **loaded
 * later, deferred** (ADR 0097). On the first render it does not exist yet, the placeholder stays
 * standing — and went literally to the image endpoint, which rejected it with 400:
 *
 *   GET /api/apps/203/images/124?path=${page.elements.tmdb.value.poster_path}  →  400
 *
 * That turned into “Bild konnte nicht geladen werden” (image could not be loaded), although nothing was broken.
 */
describe('Ein Bild fragt nicht mit einem unaufgelösten Platzhalter an', () => {
  beforeEach(() => {
    getBlob.mockReset();
    getBlob.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    aufgeloeste.clear();
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:test');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  it('holt nichts, solange der Pfad noch einen Token trägt', () => {
    mount(bild({ src: '${page.elements.tmdb.value.poster_path}', imageConnectorId: 124 }));
    expect(getBlob).not.toHaveBeenCalled();
  });

  it('zeigt dabei den Ruhezustand, nicht den Fehler', () => {
    // A not-yet is not an error. The red message would be a false report.
    const c = mount(bild({ src: '${page.elements.tmdb.value.poster_path}', imageConnectorId: 124 }));
    expect(c.querySelector('.animate-pulse')).not.toBeNull();
    expect(c.textContent).not.toMatch(/loadFailed|Kein Bild/);
  });

  it('holt das Bild, sobald der Token aufgelöst ist', () => {
    aufgeloeste.set('${page.elements.tmdb.value.poster_path}', '/c0drSbXG.jpg');
    mount(bild({ src: '${page.elements.tmdb.value.poster_path}', imageConnectorId: 124 }));
    expect(getBlob).toHaveBeenCalledWith('/api/apps/203/images/124?path=%2Fc0drSbXG.jpg');
  });

  it('lässt einen festen Pfad unberührt', () => {
    mount(bild({ src: '/logo.png', imageConnectorId: 124 }));
    expect(getBlob).toHaveBeenCalledWith('/api/apps/203/images/124?path=%2Flogo.png');
  });

  it('gilt auch für den Weg über eine Datenspalte', () => {
    mount(bild({ sourceColumn: 'bild', imageConnectorId: 124 }, [{ bild: '${noch.offen}' }]));
    expect(getBlob).not.toHaveBeenCalled();
  });
});
