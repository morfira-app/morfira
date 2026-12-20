import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * ADR 0226 — an embed `![[…]]` appears in the preview. Until 2026-10-05 it never did:
 * react-markdown discarded the scheme `attachment:` as unsafe, the `<img>` got no address.
 */

const getBlobMock = vi.fn();
vi.mock('../../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../../lib/api-client.js')>();
  return { ...mod, api: { ...mod.api, getBlob: (...a: unknown[]) => getBlobMock(...a) } };
});

const { default: MarkdownPreview } = await import('../MarkdownPreview.js');

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let n = 0;
  URL.createObjectURL = (() => `blob:probe/${++n}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  getBlobMock.mockReset();
});

describe('MarkdownPreview: Anhänge', () => {
  it('zeigt ein eingebettetes Bild und verlinkt ein PDF', async () => {
    getBlobMock.mockResolvedValue(new Blob(['x']));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        createElement(MarkdownPreview, {
          text: 'Bild: ![[foto.png]]\n\nAngebot: ![[Angebot Schmidt.pdf]]',
          appId: 1,
          noteId: 'n1',
          attachmentConnector: 'core-notes',
        })
      )
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toMatch(/^blob:probe\//);
    expect(img?.getAttribute('alt')).toBe('foto.png');
    const link = [...container.querySelectorAll('a')].find((a) =>
      a.textContent?.includes('Angebot Schmidt.pdf')
    );
    expect(link?.getAttribute('href')).toMatch(/^blob:probe\//);
    expect(getBlobMock).toHaveBeenCalledWith(
      '/api/apps/1/knowledge/notes/n1/attachments/Angebot%20Schmidt.pdf?connector=core-notes'
    );
  });
});
