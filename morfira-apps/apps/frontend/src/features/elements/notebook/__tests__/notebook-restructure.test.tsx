import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { headingsOf } from '../notebook-restructure-model.js';

/**
 * Restructuring (ADR 0505): the headings as Core finds them for splitting out, and the
 * dialog — it saves before the rebuild and sends the intended heading together with its location.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: postMock, put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));

const { default: NotebookRestructure } = await import('../NotebookRestructure.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Überschriften einer Seite', () => {
  it('ohne Kopf und Code, gleiche gezählt', () => {
    const body = '---\ntitel: x\n# kein Kopf\n---\n# A\n```\n## im Code\n```\n## B ##\n### A\n';
    expect(headingsOf(body)).toEqual([
      { text: 'A', level: 1, occurrence: 0 },
      { text: 'B', level: 2, occurrence: 0 },
      { text: 'A', level: 3, occurrence: 1 },
    ]);
  });
});

let container: HTMLElement | undefined;
let root: Root | undefined;
const flush = vi.fn();
const onChanged = vi.fn();
const nbRef = { appId: 3, pageId: 9, elementId: 5 };

async function zeige(mode: 'merge' | 'extract', bodyMd: string) {
  const c = document.createElement('div');
  document.body.appendChild(c);
  container = c;
  const r = createRoot(c);
  root = r;
  await act(async () => {
    r.render(
      createElement(NotebookRestructure, {
        mode,
        nbRef,
        note: { id: 'n1', title: 'Ziel', bodyMd },
        pages: [
          { id: 'n1', title: 'Ziel' },
          { id: 'n2', title: 'Dublette' },
        ],
        beforeRun: flush,
        onChanged,
        onOpen: vi.fn(),
        onClose: vi.fn(),
      })
    );
  });
}

async function waehle(index: number, value: string) {
  const select = container!.querySelectorAll('select')[index]!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function los() {
  await act(async () => {
    (container!.querySelector('[data-testid="notebook-restructure-run"]') as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  postMock.mockReset();
  flush.mockReset().mockResolvedValue(undefined);
  onChanged.mockReset();
});
afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('Dialog', () => {
  it('zusammenführen: die Seite selbst steht nicht zur Wahl, gespeichert wird vorher', async () => {
    postMock.mockResolvedValue({
      data: {
        noteId: 'n1',
        movedAttachments: 0,
        keptAttachments: [],
        droppedProperties: ['frist'],
        sourceInTrash: 'Dublette (zusammengeführt in Ziel)',
      },
    });
    await zeige('merge', 'Text');
    const optionen = [...container!.querySelectorAll('option')].map((o) => o.value);
    expect(optionen).toEqual(['', 'n2']);
    await waehle(0, 'n2');
    await los();
    expect(flush).toHaveBeenCalled();
    expect(postMock).toHaveBeenCalledWith('/api/apps/3/knowledge/notebook/notes/n1/merge', {
      pageId: 9,
      elementId: 5,
      sourceId: 'n2',
    });
    expect(onChanged).toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="notebook-merge-result"]')).not.toBeNull();
  });

  it('auslagern: die zweite gleichnamige Überschrift wird als solche geschickt', async () => {
    postMock.mockResolvedValue({
      data: { noteId: 'n3', title: 'A', attachmentsCopied: 0, retargeted: 0 },
    });
    await zeige('extract', '## A\neins\n## A\nzwei\n');
    await waehle(0, '1');
    await los();
    expect(postMock).toHaveBeenCalledWith('/api/apps/3/knowledge/notebook/notes/n1/extract', {
      pageId: 9,
      elementId: 5,
      heading: 'A',
      occurrence: 1,
    });
  });
});
