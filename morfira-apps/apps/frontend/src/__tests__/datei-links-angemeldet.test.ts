import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

/**
 * The UI loads links to saved files with sign-in (ADR 0320): the server does not release a retained
 * file without a token, but an `<a href>` sends none. The guard intercepts
 * the plain left click — and only that: Ctrl/middle click, foreign addresses, other paths and
 * anonymous visitors are left to the browser.
 */

const getDownload = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { getDownload } }));

const { useAuthStore } = await import('../stores/auth-store.js');
const { installResourceLinkGuard, isResourcePath } = await import('../lib/resource-links.js');

let link: HTMLAnchorElement;
const klick = (init: MouseEventInit = {}) => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  link.dispatchEvent(e);
  return e.defaultPrevented;
};

beforeAll(() => installResourceLinkGuard());

beforeEach(() => {
  getDownload.mockReset().mockResolvedValue({ blob: new Blob(['x']), filename: 'Rechnung.pdf' });
  useAuthStore.setState({ token: 'tok' } as never);
  link = document.createElement('a');
  link.href = '/api/resources/3/by-name/7f1c0e5a.pdf';
  link.textContent = 'Rechnung';
  document.body.appendChild(link);
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => link.remove());

describe('Datei-Links mit Anmeldung', () => {
  it('erkennt beide Adressformen — sonst nichts', () => {
    expect(isResourcePath('/api/resources/3/by-name/abc.pdf')).toBe(true);
    expect(isResourcePath('/api/resources/3/17')).toBe(true);
    expect(isResourcePath('/api/resources/3/by-name/a/b')).toBe(false);
    expect(isResourcePath('/api/apps/3/records')).toBe(false);
  });

  it('lädt über den API-Client statt den Browser navigieren zu lassen', () => {
    expect(klick()).toBe(true);
    expect(getDownload).toHaveBeenCalledWith('/api/resources/3/by-name/7f1c0e5a.pdf');
  });

  it('lässt Strg-Klick, anonyme Besucher und andere Links dem Browser', () => {
    expect(klick({ ctrlKey: true })).toBe(false);
    useAuthStore.setState({ token: null } as never);
    expect(klick()).toBe(false);
    useAuthStore.setState({ token: 'tok' } as never);
    link.href = '/api/apps/3/records';
    expect(klick()).toBe(false);
    link.href = 'https://example.org/api/resources/3/by-name/x.pdf';
    expect(klick()).toBe(false);
    expect(getDownload).not.toHaveBeenCalled();
  });

  it('respektiert einen Klick, den die Seite schon selbst behandelt hat', () => {
    const eigen = (e: Event) => e.preventDefault();
    link.addEventListener('click', eigen);
    klick();
    link.removeEventListener('click', eigen);
    expect(getDownload).not.toHaveBeenCalled();
  });
});
