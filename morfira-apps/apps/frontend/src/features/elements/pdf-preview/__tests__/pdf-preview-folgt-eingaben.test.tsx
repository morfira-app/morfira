import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * The PDF preview follows changed inputs (README limitation, fixed 2026-12): the element read the
 * page-value version but did not depend on it, so the debounced re-render never ran.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { post: (...a: unknown[]) => postMock(...a) },
  ApiClientError: class extends Error {},
}));

const { default: PdfPreviewElement } = await import('../PdfPreviewElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');
const { usePageContext } = await import('../../../page-context/use-page-context.js');
type Ctx = ReturnType<typeof usePageContext>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  postMock.mockReset();
  vi.useRealTimers();
});

const kontext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'P', PAGE_SLUG: 'p', elements: {} },
  user: { USERNAME: 't' },
  app: { APP_ID: 1, APP_NAME: 'A', APP_SLUG: 'a' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

describe('PDF preview', () => {
  it('renders again (debounced) when a page value changes', async () => {
    vi.useFakeTimers();
    postMock.mockResolvedValue({
      data: { artifact: { filename: 'r.pdf', mimeType: 'application/pdf', base64: 'AA==' } },
    });
    let ctx: Ctx | undefined;
    function Fang() {
      ctx = usePageContext();
      return null;
    }
    const element = {
      id: 3,
      element_type: 'pdf-preview',
      ref_name: 'vorschau',
      config: { reportId: 9 },
      data_source: null,
    } as unknown as PageElement;
    root = createRoot(document.createElement('div'));
    await act(async () =>
      root!.render(
        createElement(PageContextProvider, {
          initialContext: kontext,
          children: [
            createElement(Fang, { key: 'f' }),
            createElement(PdfPreviewElement, { key: 'p', element, appId: 1, pageId: 1 } as never),
          ],
        })
      )
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(postMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      ctx!.register('kunde', { value: 'Nowak' } as never);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(postMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(postMock.mock.calls[1]![1])).toContain('Nowak');
  });
});
