// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { RESERVED_APP_SLUGS, createApplicationSchema } from '@morfira/zod-schemas';

/**
 * ADR 0193 — an app must not carry a slug that the platform occupies as the first path segment: The
 * fixed path wins in the router, the app would never be reachable under `/<slug>`. The list is
 * reconciled against the fixed paths in `router.tsx` — a new fixed path without a reservation
 * shows up here, not at the first app that happens to have that name.
 */
const router = readFileSync(resolve(process.cwd(), 'src/router.tsx'), 'utf8');
// Also the route factories that `router.tsx` hooks in: the former address of the core administration
// (`/core-console`, ADR 0452) is in `weiterleitungen.ts`.
const fabriken = readFileSync(
  resolve(process.cwd(), 'src/features/verwaltung/weiterleitungen.ts'),
  'utf8'
);
const ersteStufen = [...`${router}\n${fabriken}`.matchAll(/path: '\/([a-z][a-z0-9-]*)/g)].map(
  (m) => m[1]!
);

describe('Reservierte App-Kürzel', () => {
  it('decken jeden festen Pfad des Routers ab', () => {
    const fehlend = [...new Set(ersteStufen)].filter((s) => !RESERVED_APP_SLUGS.has(s));
    expect(fehlend, 'feste Pfade ohne Reservierung').toEqual([]);
    expect(ersteStufen).toContain('teilen');
    expect(ersteStufen).toContain('core-console');
  });

  it('werden beim Anlegen abgewiesen', () => {
    const r = createApplicationSchema.safeParse({ slug: 'teilen', name: 'X' });
    expect(r.success).toBe(false);
    expect(createApplicationSchema.safeParse({ slug: 'wissen', name: 'X' }).success).toBe(true);
    // The former address of the core administration redirects (ADR 0452) — an app of this name
    // would never be reachable.
    expect(createApplicationSchema.safeParse({ slug: 'core-console', name: 'X' }).success).toBe(
      false
    );
  });
});
