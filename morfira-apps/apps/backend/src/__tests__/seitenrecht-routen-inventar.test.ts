// Guard for the page permission inventory (spike V1).
//
// Every route that `createApp()` registers needs a category in `ROUTEN_KATEGORIE` — otherwise
// there would be an entry point that nobody knows how the page permission reaches. Conversely, the
// table must not name a route that does not (or no longer) exist.
//
// **Why the router stack and not the source text:** Express 5 (router@2) builds the stack when
// `createApp()` is called completely, nested routers included (`adminRouter`
// mounts 34 sub-routers without a prefix). A regex over `routes/**/*.ts` would, by contrast, see only what is
// literally spelled `xRouter.get('/path'` — a route registered via a helper function, a loop or
// `router.route()` would slip past it, and the prefixes would be in a second
// file. The one gap in router@2: a `use('/prefix', router)` layer does not keep its path
// as a string, only as a matcher function. The prefix *candidates* therefore come from the
// source text (`.use('/…'`), and the layer's matcher decides which one it is. If none matches or
// more than one, the test fails loudly instead of silently running routes under a wrong path.

import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { requireAdmin } = await import('../middleware/auth.js');
const { adminRouter } = await import('../routes/admin.js');
const { ROUTEN_KATEGORIE, ADMIN_PRAEFIX } =
  await import('../services/seitenrecht/routen-inventar.js');

/** The excerpt of a router@2 layer that the guard reads. */
interface Layer {
  handle: unknown;
  slash: boolean;
  matchers: Array<(path: string) => { path: string } | false>;
  route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: unknown }> };
}

interface GefundeneRoute {
  schluessel: string;
  handler: unknown[];
}

const SRC = join(import.meta.dirname, '..');

/** All `.use('/…'` prefixes from `app.ts` and `routes/**` — the candidates for router layers. */
function praefixKandidaten(): string[] {
  const dateien = [
    join(SRC, 'app.ts'),
    ...readdirSync(join(SRC, 'routes'), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => join(SRC, 'routes', f)),
  ];
  const kandidaten = new Set<string>();
  for (const datei of dateien) {
    for (const m of readFileSync(datei, 'utf8').matchAll(/\.use\(\s*'(\/[^']*)'/g)) {
      kandidaten.add(m[1]!);
    }
  }
  return [...kandidaten];
}

function stackVon(handle: unknown): Layer[] | undefined {
  const stack = (handle as { stack?: unknown } | null)?.stack;
  return Array.isArray(stack) ? (stack as Layer[]) : undefined;
}

function normalisiert(pfad: string): string {
  return pfad.length > 1 && pfad.endsWith('/') ? pfad.slice(0, -1) : pfad;
}

/** All routes of a stack, recursively through mounted routers. */
function routenAus(stack: Layer[], kandidaten: string[], praefix = ''): GefundeneRoute[] {
  const routen: GefundeneRoute[] = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const methode of Object.keys(layer.route.methods)) {
        routen.push({
          schluessel: `${methode.toUpperCase()} ${normalisiert(praefix + layer.route.path)}`,
          handler: layer.route.stack.map((l) => l.handle),
        });
      }
      continue;
    }
    const kinder = stackVon(layer.handle);
    if (!kinder) continue; // middleware (limiter, barriers) — not a route
    let eigenerPraefix = '';
    if (!layer.slash) {
      const treffer = kandidaten.filter((k) => {
        const m = layer.matchers[0]?.(`${k}/x`);
        return m !== false && m?.path === k;
      });
      if (treffer.length !== 1) {
        throw new Error(
          `Router-Layer unter '${praefix}': Präfix nicht eindeutig ermittelbar (${treffer.join(', ') || 'kein Kandidat'})`
        );
      }
      eigenerPraefix = treffer[0]!;
    }
    routen.push(...routenAus(kinder, kandidaten, praefix + eigenerPraefix));
  }
  return routen;
}

function alleRouten(): GefundeneRoute[] {
  const app = createApp() as unknown as { router: { stack: Layer[] } };
  return routenAus(app.router.stack, praefixKandidaten());
}

describe('Seitenrecht: jede Route hat eine Kategorie (Spike V1)', () => {
  const routen = alleRouten();
  const schluessel = routen.map((r) => r.schluessel);

  it('liest den Router-Stack überhaupt (Plausibilität gegen einen leeren Fund)', () => {
    expect(schluessel).toContain('POST /api/apps/:appId/pages/:pageId/resolve');
    expect(schluessel).toContain('GET /api/apps/:appId/pages/:slug');
    expect(schluessel.filter((s) => s.includes(ADMIN_PRAEFIX)).length).toBeGreaterThan(100);
  });

  it('keine Route ist doppelt registriert', () => {
    const doppelt = schluessel.filter((s, i) => schluessel.indexOf(s) !== i);
    expect(doppelt).toEqual([]);
  });

  it('jede Route außerhalb von /api/admin steht in ROUTEN_KATEGORIE', () => {
    const fehlend = schluessel.filter(
      (s) => !s.split(' ')[1]!.startsWith(ADMIN_PRAEFIX) && !(s in ROUTEN_KATEGORIE)
    );
    expect(
      fehlend,
      'Neue Route? Kategorie in services/seitenrecht/routen-inventar.ts eintragen'
    ).toEqual([]);
  });

  it('ROUTEN_KATEGORIE nennt keine Route, die es nicht gibt', () => {
    const vorhanden = new Set(schluessel);
    const verwaist = Object.keys(ROUTEN_KATEGORIE).filter((s) => !vorhanden.has(s));
    expect(verwaist).toEqual([]);
  });

  it('ROUTEN_KATEGORIE nennt keine Route unter /api/admin (die deckt die Präfix-Regel)', () => {
    const doppelt = Object.keys(ROUTEN_KATEGORIE).filter((s) =>
      s.split(' ')[1]!.startsWith(ADMIN_PRAEFIX)
    );
    expect(doppelt).toEqual([]);
  });

  it('die Präfix-Regel stimmt: requireAdmin steht im adminRouter vor jedem Sub-Router', () => {
    const stack = stackVon(adminRouter)!;
    const schranke = stack.findIndex((l) => l.handle === requireAdmin);
    const ersterRouter = stack.findIndex((l) => stackVon(l.handle) !== undefined || l.route);
    expect(schranke).toBeGreaterThanOrEqual(0);
    expect(schranke).toBeLessThan(ersterRouter);
  });

  it('eine außerhalb von /api/admin als `admin` geführte Route trägt requireAdmin selbst', () => {
    const ohneSchranke = routen
      .filter((r) => ROUTEN_KATEGORIE[r.schluessel] === 'admin')
      .filter((r) => !r.handler.includes(requireAdmin))
      .map((r) => r.schluessel);
    expect(ohneSchranke).toEqual([]);
  });
});
