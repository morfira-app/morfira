// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stylesheetGeltungsbereich } from '../features/shell/use-appearance-stylesheet.js';
import { verwaltungsModusAusPfad } from '../features/verwaltung/modus.js';

/**
 * Lockout protection of the released stylesheet (ADR 0095 point 8, ADR 0432 section 9): In
 * administration mode the shell carries no `data-app-scope`, so that the form with which one switches off a broken
 * stylesheet never lies inside its box.
 *
 * Until ADR 0432, `pathname.includes('/admin/')` decided — the instance level under `/<app>/admin-global/…`
 * (where Settings → Appearance lives) carried the app's scope. Now the mode decides.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const bereich = (pfad: string) => stylesheetGeltungsbereich(verwaltungsModusAusPfad(pfad), 'demo');

describe('Geltungsbereich des freigegebenen Stylesheets', () => {
  it('Seiten der App tragen den Bereich der App', () => {
    for (const pfad of ['/demo', '/demo/kunden', '/demo/help', '/demo/admin']) {
      expect(bereich(pfad), pfad).toBe('demo');
    }
  });

  it('keine Verwaltungsseite trägt ihn — auch nicht die Instanz-Ebene', () => {
    for (const pfad of [
      '/demo/admin/data',
      '/admin-global/workflows/7',
      // This is where the form with which one switches off a stylesheet lives — the case that the old
      // text comparison on `/admin/` overlooked.
      '/admin-global/settings',
      '/admin-global/operations',
      '/admin-global/building-blocks',
      // The old addresses with the app in front (only redirects now, ADR 0434) likewise.
      '/demo/admin-global/settings',
      // Builder bleiben neutral.
      '/demo/page-builder/3',
    ]) {
      expect(bereich(pfad), pfad).toBeUndefined();
    }
  });

  it('die Shell nimmt den Bereich aus dieser Funktion, nicht aus einem Textvergleich', () => {
    const shell = readFileSync(resolve(HERE, '../features/shell/AppShell.tsx'), 'utf8');
    expect(shell).toContain('stylesheetGeltungsbereich(modus, currentApp?.slug)');
    expect(shell).not.toMatch(/pathname\.includes\(\s*'\/admin/);
    expect(shell).toContain('data-app-scope={scopeSlug}');
  });
});
