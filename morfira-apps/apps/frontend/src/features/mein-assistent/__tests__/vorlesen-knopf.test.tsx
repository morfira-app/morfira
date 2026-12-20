import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The speaker on an answer of the bar (ADR 0575): without a voice no button; with one it fetches
 * part by part from the server — the next one while the previous one plays —, only one answer
 * plays at a time, and an error is stated instead of swallowed.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

let verfuegbar = true;
const geholt: Array<{ text: string; teil: number }> = [];
let teile = 2;
let holFehler: Error | null = null;
/** Parts after the first stay pending until their signal aborts, like a slow server. */
let folgeteileHaengen = false;
vi.mock('../../../lib/api-client.js', async (orig) => {
  const echt = await orig<typeof import('../../../lib/api-client.js')>();
  return {
    ...echt,
    api: {
      ...echt.api,
      get: async () => ({ data: { available: verfuegbar } }),
      postBlobMitKopf: async (
        _p: string,
        body: { text: string; teil: number },
        signal?: AbortSignal
      ) => {
        geholt.push(body);
        if (holFehler) throw holFehler;
        if (folgeteileHaengen && body.teil > 0) {
          await new Promise((_, reject) =>
            signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError'))
            )
          );
        }
        return {
          blob: new Blob([`teil-${body.teil}`]),
          headers: new Headers({ 'X-Vorlesen-Teile': String(teile) }),
        };
      },
    },
  };
});

/** A sound that ends only when the test says so. */
class FakeAudio {
  static alle: FakeAudio[] = [];
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  pausiert = false;
  constructor(public src: string) {
    FakeAudio.alle.push(this);
  }
  play() {
    return Promise.resolve();
  }
  pause() {
    this.pausiert = true;
  }
}

const { default: VorlesenKnopf } = await import('../VorlesenKnopf.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { ApiClientError } = await import('../../../lib/api-client.js');

let root: Root | null = null;
let container: HTMLElement | null = null;
const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));

async function zeige(...texte: string[]): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        texte.map((text, i) => createElement(VorlesenKnopf, { key: i, text, testId: `v${i}` }))
      )
    );
  });
  await warte();
  return container;
}
const kn = (el: Element, id: string) =>
  el.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  verfuegbar = true;
  teile = 2;
  holFehler = null;
  folgeteileHaengen = false;
  geholt.length = 0;
  FakeAudio.alle = [];
  vi.stubGlobal('Audio', FakeAudio);
  let n = 0;
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => `blob:${++n}`, revokeObjectURL: vi.fn() });
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

describe('VorlesenKnopf', () => {
  it('ohne Stimme gibt es keinen Knopf', async () => {
    verfuegbar = false;
    const el = await zeige('Hallo.');
    expect(kn(el, 'v0-start')).toBeNull();
  });

  it('spielt Teil für Teil und holt den nächsten, während der vorige läuft', async () => {
    const el = await zeige('Erster Satz. Zweiter Satz.');
    await act(async () => kn(el, 'v0-start')!.click());
    await warte();
    // Part 0 plays, part 1 is already on its way.
    expect(geholt.map((g) => g.teil)).toEqual([0, 1]);
    expect(FakeAudio.alle).toHaveLength(1);
    expect(kn(el, 'v0-stopp')).not.toBeNull();
    await act(async () => FakeAudio.alle[0]!.onended!());
    await warte();
    expect(FakeAudio.alle).toHaveLength(2);
    await act(async () => FakeAudio.alle[1]!.onended!());
    await warte();
    // Done: the speaker again, nothing more fetched.
    expect(kn(el, 'v0-start')).not.toBeNull();
    expect(geholt).toHaveLength(2);
    expect(geholt[0]!.text).toBe('Erster Satz. Zweiter Satz.');
  });

  it('es spielt nur eine Antwort: die zweite hält die erste an', async () => {
    teile = 1;
    const el = await zeige('Eins.', 'Zwei.');
    await act(async () => kn(el, 'v0-start')!.click());
    await warte();
    await act(async () => kn(el, 'v1-start')!.click());
    await warte();
    expect(FakeAudio.alle[0]!.pausiert).toBe(true);
    expect(kn(el, 'v0-start')).not.toBeNull();
    expect(kn(el, 'v1-stopp')).not.toBeNull();
  });

  it('Stopp hält an und holt nichts weiter', async () => {
    teile = 3;
    const el = await zeige('A. B. C.');
    await act(async () => kn(el, 'v0-start')!.click());
    await warte();
    await act(async () => kn(el, 'v0-stopp')!.click());
    await act(async () => FakeAudio.alle[0]!.onended?.());
    await warte();
    expect(FakeAudio.alle[0]!.pausiert).toBe(true);
    expect(FakeAudio.alle).toHaveLength(1);
    expect(geholt.map((g) => g.teil)).toEqual([0, 1]);
  });

  it('a part fetched ahead and aborted by stop or error leaves no unhandled rejection', async () => {
    teile = 3;
    folgeteileHaengen = true;
    const unbehandelt: unknown[] = [];
    const merke = (grund: unknown) => unbehandelt.push(grund);
    process.on('unhandledRejection', merke);
    try {
      const el = await zeige('A. B. C.');
      // Error while playing: the pending part 1 is aborted.
      await act(async () => kn(el, 'v0-start')!.click());
      await warte();
      await act(async () => FakeAudio.alle[0]!.onerror!());
      await warte();
      expect(el.querySelector('[role="alert"]')!.textContent).toBe('meinAssistent.vorlesenFehler');
      // Stop while playing: the same.
      await act(async () => kn(el, 'v0-start')!.click());
      await warte();
      await act(async () => kn(el, 'v0-stopp')!.click());
      await warte();
      await warte();
      expect(unbehandelt).toEqual([]);
    } finally {
      process.off('unhandledRejection', merke);
    }
  });

  it('ist die Stimme weg, sagt der Knopf das', async () => {
    holFehler = new ApiClientError({ code: 'AI_NOT_CONFIGURED', message: 'x' }, 503);
    const el = await zeige('Hallo.');
    await act(async () => kn(el, 'v0-start')!.click());
    await warte();
    expect(el.querySelector('[role="alert"]')!.textContent).toBe('meinAssistent.vorlesenNichtDa');
    expect(kn(el, 'v0-start')).not.toBeNull();
  });
});
