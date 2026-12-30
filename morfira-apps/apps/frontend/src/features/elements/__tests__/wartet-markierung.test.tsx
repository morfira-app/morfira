import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * BA37 (ADR 0637, addendum): what is empty because it waits for a selection carries `data-wartet` — the look
 * at the page (Blick) then does not report the empty area as a defect. Every other empty reason stays without.
 */
vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {}, useParams: () => ({}) }));
vi.mock('../../shared/bestandteil-im-cache.js', () => ({ useBestandteilImCache: () => false }));

const { default: EmptyState, SourceWaitingContext } = await import('../EmptyState.js');

let root: Root | undefined;
let box: HTMLDivElement | undefined;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function zeige(wartet: boolean, compact = false) {
  box = document.createElement('div');
  root = createRoot(box);
  act(() =>
    root!.render(
      <SourceWaitingContext.Provider value={wartet}>
        <EmptyState reason="no-rows" compact={compact} />
      </SourceWaitingContext.Provider>
    )
  );
  return box.querySelector('[data-wartet]');
}
afterEach(() => act(() => root?.unmount()));

describe('data-wartet', () => {
  it('steht am wartenden Leerzustand, auch kompakt', () => {
    expect(zeige(true)).not.toBeNull();
    expect(zeige(true, true)).not.toBeNull();
  });
  it('fehlt, wenn die Quelle gefragt wurde und nichts lieferte', () => {
    expect(zeige(false)).toBeNull();
  });
});
