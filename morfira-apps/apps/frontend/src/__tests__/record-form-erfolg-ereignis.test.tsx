import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0304 — `successEvent`: After successful saving or deleting, the form sends an
 * event, such as the `closeEvent` of its dialog. Until then only a submit action closed its
 * dialog; a form that writes directly into the table left it open. An error sends nothing.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
const { postMock, getMock, deleteMock } = vi.hoisted(() => ({
  postMock: vi.fn(),
  getMock: vi.fn(),
  deleteMock: vi.fn(),
}));
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, get: getMock, delete: deleteMock },
  ApiClientError: class extends Error {},
}));

const { default: RecordFormElement } =
  await import('../features/elements/record-form/RecordFormElement.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { kalenderUmgebung } = await import('./kalender-umgebung.js');

let container: HTMLDivElement;
let root: Root;
let ereignisse: Array<{ name: string; source?: string }> = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  ereignisse = [];
  postMock.mockReset();
  getMock.mockReset();
  deleteMock.mockReset();
});

/** Listens on the page's bus — like a dialog with `closeEvent`. */
function Lauscher(): ReactElement | null {
  const ctx = usePageContext();
  useEffect(
    () => ctx.bus.on('custom', (e: { name: string; source?: string }) => void ereignisse.push(e)),
    [ctx]
  );
  return null;
}

async function formular(
  config: Record<string, unknown>,
  initialData: unknown[] = []
): Promise<HTMLDivElement> {
  const element = {
    id: 5,
    element_type: 'record-form',
    ref_name: 'details',
    config: {
      collection: 'auftraege',
      fields: [{ name: 'titel', label: 'Titel', type: 'text' }],
      ...config,
    },
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      kalenderUmgebung(
        createElement(
          'div',
          null,
          createElement(Lauscher),
          createElement(RecordFormElement, { element, initialData, appId: 1, pageId: 1 })
        )
      )
    );
  });
  return container;
}

const klick = async (el: Element | null) => {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('record-form: Ereignis nach Erfolg', () => {
  it('nach dem Anlegen', async () => {
    postMock.mockResolvedValue({ data: { recordKey: 'A-1' } });
    const div = await formular({ successEvent: 'auftrag_gespeichert' });
    await klick(div.querySelector('[data-testid="record-submit"]'));
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(ereignisse).toEqual([{ name: 'auftrag_gespeichert', source: 'details' }]);
  });

  it('nach dem Löschen', async () => {
    getMock.mockResolvedValue({ data: [] }); // no references
    deleteMock.mockResolvedValue({});
    const div = await formular({ successEvent: 'auftrag_gespeichert', allowDelete: true }, [
      { record_key: 'A-1', titel: 'Dach' },
    ]);
    const loeschen = [...div.querySelectorAll('button')].find(
      (b) => b.textContent === 'recordForm.delete'
    );
    await klick(loeschen ?? null);
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(ereignisse.map((e) => e.name)).toEqual(['auftrag_gespeichert']);
  });

  it('kein Ereignis, wenn das Speichern scheitert', async () => {
    postMock.mockRejectedValue(new Error('kaputt'));
    const div = await formular({ successEvent: 'auftrag_gespeichert' });
    await klick(div.querySelector('[data-testid="record-submit"]'));
    expect(ereignisse).toEqual([]);
  });

  it('ohne successEvent bleibt der Bus still', async () => {
    postMock.mockResolvedValue({ data: { recordKey: 'A-1' } });
    const div = await formular({});
    await klick(div.querySelector('[data-testid="record-submit"]'));
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(ereignisse).toEqual([]);
  });
});
