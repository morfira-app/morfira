import { describe, it, expect, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * An app address that is not in the person's list:
 * a clear statement with a way back — instead of “Seite aus der Navigation auswählen” under `/<app>`
 * and in red “Seite nicht gefunden” under `/<app>/<page>`. For every app, not just Knowledge.
 */

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children?: unknown; to: string }) =>
    createElement('a', { ...rest, href: to }, children as never),
}));

const { default: KeinZugang } = await import('../KeinZugang.js');

describe('KeinZugang', () => {
  it('sagt, was los ist, wer hilft, und führt zur Startseite', () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(createElement(KeinZugang)));
    expect(host.querySelector('[data-testid="kein-zugang"]')?.getAttribute('role')).toBe('status');
    expect(host.querySelector('h1')?.textContent).toBe('shell.keinZugang.titel');
    expect(host.textContent).toContain('shell.keinZugang.text');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/');
    act(() => root.unmount());
  });

  it('die Startseite einer App und jede ihrer Seiten antworten so, wenn die App nicht in der Liste steht', () => {
    const router = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../../../router.tsx'),
      'utf8'
    );
    // `/$appSlug`: only once the list is there — otherwise the statement would flash up briefly
    // while loading.
    expect(router).toMatch(/if \(appsData && !app\) return <KeinZugang \/>;/);
    // `/$appSlug/$pageSlug`
    expect(router).toMatch(/if \(!app\) return <KeinZugang \/>;/);
    // The old answer without an app no longer exists there.
    expect(router).not.toMatch(/if \(!app \|\| !params\.pageSlug\)/);
  });
});
