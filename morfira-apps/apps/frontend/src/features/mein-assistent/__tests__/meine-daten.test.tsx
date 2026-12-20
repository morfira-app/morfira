import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * "Meine Daten beim Assistenten" (My data with the assistant) (ADR 0578): download fetches the
 * information as a file, "alles löschen" (delete all) asks first and deletes only with confirmation.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
let bestaetigt = true;
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => bestaetigt }));
const getDownload = vi.fn(async () => ({ blob: new Blob(['{}']), filename: 'meine-daten.json' }));
const del = vi.fn(async () => ({}));
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: {
    getDownload: (...a: unknown[]) => getDownload(...(a as [])),
    delete: (...a: unknown[]) => del(...(a as [])),
  },
}));
const saveBlob = vi.fn();
vi.mock('../../../lib/save-blob.js', () => ({ saveBlob: (...a: unknown[]) => saveBlob(...a) }));

const { default: MeineDaten } = await import('../MeineDaten.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

let root: Root | null = null;
let container: HTMLElement | null = null;
const onGeloescht = vi.fn();
async function zeige(): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient();
  await act(async () => {
    root!.render(
      createElement(QueryClientProvider, { client: qc }, createElement(MeineDaten, { onGeloescht }))
    );
  });
  return container;
}
const klick = async (el: Element, id: string) => {
  await act(async () => {
    el.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
};

beforeEach(() => {
  bestaetigt = true;
  for (const f of [getDownload, del, saveBlob, onGeloescht]) f.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('MeineDaten', () => {
  it('herunterladen holt die Auskunft als Datei', async () => {
    const el = await zeige();
    await klick(el, 'mein-assistent-daten-herunterladen');
    expect(getDownload).toHaveBeenCalledWith('/api/assistent/meine-daten?download=1');
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'meine-daten.json');
  });

  it('„alles löschen“ ohne Bestätigung löscht nichts', async () => {
    bestaetigt = false;
    const el = await zeige();
    await klick(el, 'mein-assistent-daten-loeschen');
    expect(del).not.toHaveBeenCalled();
  });

  it('„alles löschen“ mit Bestätigung löscht und sagt es', async () => {
    const el = await zeige();
    await klick(el, 'mein-assistent-daten-loeschen');
    expect(del).toHaveBeenCalledWith('/api/assistent/meine-daten?bestaetigt=ja');
    expect(onGeloescht).toHaveBeenCalled();
    expect(el.querySelector('[role="status"]')!.textContent).toBe(
      'meinAssistent.meineDaten.geloescht'
    );
  });
});
