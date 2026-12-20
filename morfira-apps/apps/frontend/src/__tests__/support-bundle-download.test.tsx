import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '../lib/i18n.js';

/**
 * Support bundle for download (ADR 0515): “neutral” loads immediately, “mit Protokollen” (with logs) asks first —
 * the file can contain personal data. Canceled means: no fetch.
 */

const getBlobMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), getBlob: getBlobMock },
}));

const { default: SupportBundleDownload } =
  await import('../features/admin/SupportBundleDownload.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
});

let container: HTMLElement;
let root: Root;

async function zeige() {
  getBlobMock.mockReset().mockResolvedValue(new Blob(['{}'], { type: 'application/json' }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(ConfirmProvider, null, createElement(SupportBundleDownload)));
  });
}

const klick = async (sel: string) =>
  act(async () => {
    (document.querySelector(sel) as HTMLButtonElement).click();
  });

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SupportBundleDownload', () => {
  it('downloads the neutral stage without asking', async () => {
    await zeige();
    await klick('[data-testid="support-bundle-neutral"]');
    expect(getBlobMock).toHaveBeenCalledWith('/api/admin/support-bundle?stufe=neutral');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('asks before the stage with logs, and fetches nothing when cancelled', async () => {
    await zeige();
    await klick('[data-testid="support-bundle-protokolle"]');
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('personal data');
    expect(getBlobMock).not.toHaveBeenCalled();
    const knoepfe = [...dialog!.querySelectorAll('button')];
    await act(async () => {
      knoepfe[0]!.click(); // Abbrechen
    });
    expect(getBlobMock).not.toHaveBeenCalled();

    await klick('[data-testid="support-bundle-protokolle"]');
    const zweite = [...document.querySelector('[role="dialog"]')!.querySelectorAll('button')];
    await act(async () => {
      zweite[zweite.length - 1]!.click(); // Herunterladen
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(getBlobMock).toHaveBeenCalledWith('/api/admin/support-bundle?stufe=protokolle');
  });
});
