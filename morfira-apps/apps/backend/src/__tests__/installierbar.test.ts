import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * GUARD for installability (ADR 0160).
 *
 * A manifest is a file that nobody compiles: a typo is only noticed on the phone — and there only
 * when someone has one at hand. So what is checked here is what Chromium requires for
 * “installable” and what the share target carries.
 */
/** Read from the backend test — in the frontend vitest runs in jsdom, where `import.meta.url`
 *  is missing and every file access goes nowhere. */
const lies = (pfad: string) =>
  readFileSync(fileURLToPath(new URL(`../../../frontend/${pfad}`, import.meta.url)), 'utf8');

const manifest = JSON.parse(lies('public/manifest.webmanifest')) as {
  name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  icons?: Array<{ src: string; sizes: string; purpose?: string }>;
  share_target?: { action?: string; method?: string; params?: Record<string, string> };
};

describe('installierbare Web-App', () => {
  it('erfüllt die Bedingungen, die ein Browser fürs Installieren stellt', () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    const groessen = (manifest.icons ?? []).map((i) => i.sizes);
    // Without 192 **and** 512, Chromium does not offer installation.
    expect(groessen).toContain('192x192');
    expect(groessen).toContain('512x512');
    // A maskable icon prevents Android from cropping the image into a circle.
    expect((manifest.icons ?? []).some((i) => i.purpose === 'maskable')).toBe(true);
  });

  it('die Symboldateien gibt es wirklich', () => {
    for (const icon of manifest.icons ?? []) {
      const bytes = readFileSync(
        fileURLToPath(new URL(`../../../frontend/public${icon.src}`, import.meta.url))
      );
      expect(bytes.length, `${icon.src} ist leer`).toBeGreaterThan(500);
      expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    }
  });

  it('das Teilen-Ziel landet auf einer Seite, die es gibt, und nimmt drei Felder an', () => {
    const ziel = manifest.share_target;
    expect(ziel?.method).toBe('GET'); // POST would need interception in the service worker — a different scope
    // Since ADR 0193 a signpost of the platform instead of a hard-coded app address: imported
    // under a different abbreviation (`Kürzel`), `/wissen/teilen` led nowhere.
    expect(ziel?.action).toBe('/teilen');
    expect(Object.keys(ziel?.params ?? {}).sort()).toEqual(['text', 'title', 'url']);

    // The signpost is a fixed route in the router …
    expect(lies('src/router.tsx')).toContain("path: '/teilen'");
    // … and the bundle brings a page that registers itself as the target.
    const bundle = JSON.parse(lies('../../bundles/wissen/wissen.json')) as {
      pages: Array<{ slug: string; meta?: { shareTarget?: boolean } }>;
    };
    expect(
      bundle.pages.filter((p) => p.meta?.shareTarget).map((p) => p.slug),
      'keine Seite des Bündels meldet sich als Teilen-Ziel'
    ).toEqual(['teilen']);
  });

  it('index.html verweist auf das Manifest, main.tsx registriert den Service-Worker', () => {
    expect(lies('index.html')).toContain('rel="manifest"');
    const main = lies('src/main.tsx');
    // Since ADR 0585, `lib/service-worker.ts` registers and remembers the result; `main.tsx`
    // calls it after loading.
    expect(main).toContain('registriereServiceWorker()');
    const sw = lies('src/lib/service-worker.ts');
    expect(sw).toContain("navigator.serviceWorker.register('/sw.js')");
    // Only in a secure context: over http:// there is no service worker, and an error during
    // development should not show up in the console.
    expect(main).toContain('window.isSecureContext');
    expect(sw).toContain('window.isSecureContext');
  });

  it('nginx liefert Manifest und Service-Worker so aus, wie ein Browser sie erwartet', () => {
    // Two traps that only show on the phone: nginx's mime.types does NOT know `.webmanifest`
    // (without its own type a binary stream is served, and some browsers silently ignore it), and
    // a cached service worker survives the update.
    const conf = lies('nginx.conf');
    expect(conf).toContain('location = /manifest.webmanifest');
    expect(conf).toContain('application/manifest+json');
    expect(conf).toMatch(/location = \/sw\.js[\s\S]*?no-store/);
  });

  it('der Service-Worker speichert nichts', () => {
    const sw = lies('public/sw.js');
    // A cache that outlives a response may show the next person at the device what they must not
    // see. Offline capability is a scope of its own with its own trade-off.
    expect(sw).not.toContain('caches.open');
    expect(sw).not.toContain('cache.put');
    expect(sw).toContain("addEventListener('fetch'");
  });
});
