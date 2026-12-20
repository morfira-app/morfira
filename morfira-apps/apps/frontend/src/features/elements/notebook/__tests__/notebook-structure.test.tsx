import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Structure proposal (ADR 0507): an open proposal of the section stands there, without asking the model
 * again; each item is decided individually, and a rejected item (such as an overview
 * without an approval role) stays open and says why.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const getMock = vi.fn();
const postMock = vi.fn();
class ApiClientError extends Error {}
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiClientError,
}));

const { default: NotebookStructure } = await import('../NotebookStructure.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const posten = (index: number, kind: string, extra: Record<string, unknown> = {}) => ({
  index,
  kind,
  status: 'open',
  reason: 'weil',
  folder: null,
  tag: null,
  title: null,
  intro: null,
  notes: [{ id: 'a', title: 'Dach' }],
  hidden: 0,
  result: null,
  ...extra,
});
const VORSCHLAG = {
  id: 'p1',
  folder: 'Kunden',
  status: 'open',
  model: null,
  dropped: [],
  items: [posten(0, 'tag', { tag: 'dach' }), posten(1, 'overview', { title: 'Dächer' })],
};

let container: HTMLElement;
let root: Root;
const onChanged = vi.fn();

async function zeige(section: string | null) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(NotebookStructure, {
        nbRef: { appId: 3, pageId: 9, elementId: 5 },
        section,
        onChanged,
        onOpen: vi.fn(),
        onClose: vi.fn(),
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function klick(el: Element | null | undefined) {
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const knopf = (scope: Element, text: string) =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => {
  getMock.mockReset().mockResolvedValue({ data: [VORSCHLAG] });
  postMock.mockReset();
  onChanged.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Strukturvorschlag', () => {
  it('zeigt den offenen Vorschlag des Abschnitts, ohne das Modell neu zu fragen', async () => {
    await zeige('Kunden');
    expect(container.querySelector('[data-testid="structure-item-0"]')).not.toBeNull();
    expect(postMock).not.toHaveBeenCalled();
    // Counter-check: in another section it does not exist — there, asking is offered.
    act(() => root.unmount());
    container.remove();
    await zeige('Personal');
    expect(container.querySelector('[data-testid="notebook-structure-propose"]')).not.toBeNull();
  });

  it('übernimmt einzeln; eine Absage bleibt am Posten stehen, er bleibt offen', async () => {
    await zeige('Kunden');
    postMock.mockResolvedValueOnce({
      data: {
        ...VORSCHLAG,
        items: [{ ...VORSCHLAG.items[0], status: 'accepted' }, VORSCHLAG.items[1]],
      },
    });
    await klick(
      knopf(
        container.querySelector('[data-testid="structure-item-0"]')!,
        'notebook.structureAccept'
      )
    );
    expect(postMock).toHaveBeenCalledWith(
      '/api/apps/3/knowledge/notebook/structure-proposals/p1/items/0/accept',
      { pageId: 9, elementId: 5 }
    );
    expect(onChanged).toHaveBeenCalled();

    postMock.mockRejectedValueOnce(new ApiClientError('Freigabe nötig'));
    const zweiter = container.querySelector('[data-testid="structure-item-1"]')!;
    await klick(knopf(zweiter, 'notebook.structureAccept'));
    expect(zweiter.textContent).toContain('Freigabe nötig');
    expect(knopf(zweiter, 'notebook.structureAccept')).toBeDefined();
  });
});
