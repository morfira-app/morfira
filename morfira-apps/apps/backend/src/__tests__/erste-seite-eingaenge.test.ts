import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Every load path of a page fetches only the **first page** for a table in server mode (ADR 0443,
 * A-M2) — the public path was missing (second round, reviewer N7). Build-shape guard: every call of
 * `runDataSourceQuery` that passes the visible time range (= a page load) also passes
 * `!reportsTruncation(el)`.
 */
const DATEIEN = ['services/page-service.ts', 'routes/apps.ts', 'routes/public.ts'];

describe('Seiten-Loads holen bei Server-Paging nur die erste Seite', () => {
  for (const datei of DATEIEN) {
    it(datei, () => {
      const code = readFileSync(fileURLToPath(new URL(`../${datei}`, import.meta.url)), 'utf8');
      const aufrufe = [...code.matchAll(/runDataSourceQuery\(([\s\S]*?)\);/g)]
        .map((m) => m[1] ?? '')
        .filter((a) => a.includes('visibleRangeFor('));
      expect(aufrufe.length, 'kein Seiten-Load gefunden').toBeGreaterThan(0);
      for (const a of aufrufe) expect(a).toContain('!reportsTruncation(el)');
    });
  }
});
