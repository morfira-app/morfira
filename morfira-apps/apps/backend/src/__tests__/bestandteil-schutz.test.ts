import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Guard for ADR 0450: no path through the admin API rebuilds a
 * built-in part of Morfira.**
 *
 * Over the **class**, not single cases:
 * 1. Every writing route of the admin router — read from the router itself, including prefix mounts —
 *    appears exactly once in `BESTANDTEIL_ROUTEN`, and no entry is orphaned. A new route without
 *    a decision “bundle or operator” makes this test fail.
 * 2. The lock sits before all sub-routers (a route before it would bypass it), and the server
 *    turns it on at startup (`index.ts`).
 * 3. **Every** locked route is fired once against a built-in part and must answer with
 *    `409 SYSTEM_APP_PROTECTED` — a lock that its trigger does not reach is none.
 * 4. The operator paths stay open, also the conditional ones (re-enabling, variable values); the
 *    delivery path over HTTP is closed since ADR 0451.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { adminRouter } = await import('../routes/admin.js');
const { adminAuditTrail } = await import('../middleware/admin-audit.js');
const { BESTANDTEIL_ROUTEN, bestandteilSchutz, schutzEintragFuer } =
  await import('../middleware/bestandteil-schutz.js');
const { setzeBestandteileFuerTest } = await import('../services/bestandteile.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'pruefer',
  displayName: 'Prüfer',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
} as never);

/** This check's Core administration — and an operator app next to it. */
const BESTANDTEIL = 186;
const KUNDEN_APP = 5;

interface Layer {
  handle: ((...a: unknown[]) => unknown) & { stack?: Layer[] };
  route?: { path: string | string[]; methods: Record<string, boolean> };
  slash?: boolean;
  path?: string;
  match?: (p: string) => boolean;
}

const MUTATING = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** All writing routes under `/api/admin`, prefix mounts (`/stylesheets`) resolved. */
function schreibendeRouten(stack: Layer[], praefix = ''): string[] {
  const out: string[] = [];
  for (const layer of stack) {
    if (layer.route) {
      const pfade = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const [m, an] of Object.entries(layer.route.methods)) {
        if (!an || !MUTATING.includes(m.toUpperCase())) continue;
        for (const p of pfade) {
          out.push(`${m.toUpperCase()} ${praefix}${p === '/' && praefix ? '' : p}`);
        }
      }
    } else if (layer.handle.stack) {
      let unter = praefix;
      if (!layer.slash) {
        // A router under its own path: the layer reads the path only when matching.
        expect(layer.match?.('/stylesheets/x'), 'unbekannter Präfix-Mount im Admin-Router').toBe(
          true
        );
        unter = `${praefix}${layer.path ?? ''}`;
      }
      out.push(...schreibendeRouten(layer.handle.stack, unter));
    }
  }
  return out;
}

const stack = (adminRouter as unknown as { stack: Layer[] }).stack;
const alleRouten = schreibendeRouten(stack);
const eintraege = BESTANDTEIL_ROUTEN.map((e) => `${e.method} ${e.path}`);

/** A concrete address for a pattern — the app always the built-in part. */
function adresse(muster: string, appId = BESTANDTEIL): string {
  const werte: Record<string, string> = {
    appId: String(appId),
    collection: 'kunden',
    name: 'probe',
    key: 'PROBE',
    slug: 'probe',
  };
  return muster
    .split('/')
    .map((s) => (s.startsWith(':') ? (werte[s.slice(1)] ?? '7') : s))
    .join('/');
}

function senden(method: string, pfad: string, body: unknown = {}) {
  const r = request(app);
  const url = `/api/admin${pfad}`;
  const req =
    method === 'POST'
      ? r.post(url)
      : method === 'PUT'
        ? r.put(url)
        : method === 'PATCH'
          ? r.patch(url)
          : r.delete(url);
  return req.set('Authorization', `Bearer ${token}`).send(body as object);
}

interface Lage {
  /** Which app does the object belong to that a route addresses through its row? */
  zeileGehoert: number;
  variablen: Array<{ key: string; value: string; description: string | null }>;
}
let lage: Lage;

beforeEach(() => {
  lage = {
    zeileGehoert: BESTANDTEIL,
    variablen: [],
  };
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (s.startsWith('SELECT app_id FROM app.')) {
      return { rows: [{ app_id: lage.zeileGehoert }], rowCount: 1 };
    }
    if (s.includes('FROM app.application_variable WHERE app_id')) {
      return { rows: lage.variablen, rowCount: lage.variablen.length };
    }
    return { rows: [], rowCount: 0 };
  });
  setzeBestandteileFuerTest([[BESTANDTEIL, 'core-verwaltung']]);
});

afterEach(() => {
  setzeBestandteileFuerTest(null);
});

describe('Inventar: jede schreibende Admin-Route ist entschieden', () => {
  it('liest eine plausible Zahl von Routen (sonst prüfte der Test ins Leere)', () => {
    expect(alleRouten.length).toBeGreaterThan(150);
    expect(alleRouten).toContain('POST /stylesheets');
  });

  it('jede schreibende Route steht in BESTANDTEIL_ROUTEN', () => {
    const fehlend = alleRouten.filter((r) => !eintraege.includes(r));
    expect(
      fehlend,
      'Neue schreibende Admin-Route: in middleware/bestandteil-schutz.ts als Bündel- oder ' +
        'Betreiber-Weg eintragen (ADR 0450)'
    ).toEqual([]);
  });

  it('kein Eintrag ist verwaist oder doppelt', () => {
    expect(eintraege.filter((e) => !alleRouten.includes(e))).toEqual([]);
    expect(new Set(eintraege).size).toBe(eintraege.length);
  });

  it('eine Route mit App im Pfad hat einen App-Bezug; jede Sperre findet ihre App', () => {
    for (const e of BESTANDTEIL_ROUTEN) {
      const name = `${e.method} ${e.path}`;
      if (e.path.includes(':appId')) expect(e.schutz.art, name).not.toBe('instanz');
      if (e.schutz.art !== 'buendel' && e.schutz.art !== 'bedingt') continue;
      const quelle = e.schutz.app;
      if (quelle.art === 'pfad') expect(e.path, name).toContain(':appId');
      if (quelle.art === 'zeile') expect(e.path, name).toContain(`:${quelle.param}`);
    }
  });

  it('jeder offene Weg nennt seinen Grund', () => {
    for (const e of BESTANDTEIL_ROUTEN) {
      if (e.schutz.art === 'betreiber' || e.schutz.art === 'ohne-wirkung') {
        expect(e.schutz.grund.length, `${e.method} ${e.path}`).toBeGreaterThan(5);
      }
    }
  });

  it('Literale gehen vor Platzhaltern', () => {
    expect(schutzEintragFuer('POST', '/apps/import/preview')?.eintrag.path).toBe(
      '/apps/import/preview'
    );
    expect(schutzEintragFuer('POST', '/apps/12/versions/from-bundle')?.eintrag.path).toBe(
      '/apps/:appId/versions/from-bundle'
    );
  });
});

describe('Bauform', () => {
  it('die Sperre steht hinter der Audit-Spur und vor jedem Sub-Router und jeder Route', () => {
    const spur = stack.findIndex((l) => l.handle === adminAuditTrail);
    const sperre = stack.findIndex((l) => l.handle === bestandteilSchutz);
    expect(sperre).toBeGreaterThan(spur);
    const erstesZiel = stack.findIndex((l) => l.route || l.handle.stack);
    expect(erstesZiel).toBeGreaterThan(sperre);
  });

  it('der Server schaltet den Schutz beim Start ein', () => {
    const index = readFileSync(resolve(import.meta.dirname, '../index.ts'), 'utf8');
    expect(index).toMatch(/^aktiviereBestandteilSchutz\(\);/m);
  });

  it('eine unbekannte Route mit App im Pfad gilt als Umbau (Voreinstellung gesperrt)', async () => {
    const req = { method: 'POST', path: `/apps/${BESTANDTEIL}/erfunden`, body: {}, query: {} };
    await expect(bestandteilSchutz(req as never, {} as never, vi.fn())).rejects.toMatchObject({
      statusCode: 409,
      code: 'SYSTEM_APP_PROTECTED',
    });
    const weiter = vi.fn();
    await bestandteilSchutz(
      { ...req, path: `/apps/${KUNDEN_APP}/erfunden` } as never,
      {} as never,
      weiter
    );
    expect(weiter).toHaveBeenCalledWith();
  });
});

describe('Jede gesperrte Route erreicht die Sperre', () => {
  const gesperrt = BESTANDTEIL_ROUTEN.filter((e) => e.schutz.art === 'buendel');

  it.each(gesperrt.map((e) => [`${e.method} ${e.path}`, e] as const))(
    '%s → 409 SYSTEM_APP_PROTECTED',
    async (_name, e) => {
      const res = await senden(e.method, adresse(e.path), { appId: BESTANDTEIL });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SYSTEM_APP_PROTECTED');
      expect(res.body.message).toContain('part of Morfira');
    }
  );

  it('an einer App des Betreibers greift die Sperre nicht', async () => {
    lage.zeileGehoert = KUNDEN_APP;
    for (const [method, pfad] of [
      ['DELETE', `/apps/${KUNDEN_APP}`],
      ['PATCH', '/pages/9/meta'],
      ['POST', `/apps/${KUNDEN_APP}/rename`],
    ] as const) {
      const res = await senden(method, pfad, { meta: { title: 'x' }, slug: 'neu' });
      expect(res.body.code, `${method} ${pfad}`).not.toBe('SYSTEM_APP_PROTECTED');
    }
  });

  it('ohne Bestandteile auf der Instanz fragt die Sperre die Datenbank nicht', async () => {
    setzeBestandteileFuerTest([]);
    queryMock.mockClear();
    await senden('PATCH', '/pages/9/meta', { meta: { title: 'x' } });
    const nachgeschlagen = queryMock.mock.calls.some(([sql]) =>
      String(sql).startsWith('SELECT app_id FROM app.application_page')
    );
    expect(nachgeschlagen).toBe(false);
  });
});

describe('Bedingte Wege: nur der erlaubte Fall', () => {
  const geschuetzt = (res: request.Response) => res.body.code === 'SYSTEM_APP_PROTECTED';

  it('App-Zeile: nur wieder einschalten', async () => {
    expect(geschuetzt(await senden('PUT', `/apps/${BESTANDTEIL}`, { isActive: false }))).toBe(true);
    expect(geschuetzt(await senden('PUT', `/apps/${BESTANDTEIL}`, { isPublic: true }))).toBe(true);
    expect(geschuetzt(await senden('PUT', `/apps/${BESTANDTEIL}`, { name: 'Konsole' }))).toBe(true);
    expect(
      geschuetzt(await senden('PUT', `/apps/${BESTANDTEIL}`, { isActive: true, name: 'x' }))
    ).toBe(true);
    expect(geschuetzt(await senden('PUT', `/apps/${BESTANDTEIL}`, { isActive: true }))).toBe(false);
  });

  it('Variablen: Werte und Betreiber-Schalter ja, Schlüssel und Beschreibungen nein', async () => {
    lage.variablen = [{ key: 'WISSENS_SETUP', value: '', description: 'RAG-Setup' }];
    const pfad = `/apps/${BESTANDTEIL}/variables`;
    const mit = (variables: unknown[]) => senden('PUT', pfad, { variables });
    expect(
      geschuetzt(await mit([{ key: 'WISSENS_SETUP', value: '@env/x', description: 'RAG-Setup' }]))
    ).toBe(false);
    expect(
      geschuetzt(
        await mit([
          { key: 'WISSENS_SETUP', value: '', description: 'RAG-Setup' },
          { key: 'AGENT_TOOLS_ENABLED', value: 'true' },
        ])
      )
    ).toBe(false);
    expect(
      geschuetzt(
        await mit([
          { key: 'WISSENS_SETUP', value: '', description: 'RAG-Setup' },
          { key: 'NEU', value: '1' },
        ])
      )
    ).toBe(true);
    expect(geschuetzt(await mit([]))).toBe(true);
    expect(
      geschuetzt(await mit([{ key: 'WISSENS_SETUP', value: '', description: 'anders' }]))
    ).toBe(true);
  });

  /**
   * The seeds path is closed (ADR 0451): a built-in part changes its construction only through the
   * in-process reconciliation. `origin=factory` is a caller's statement — it opens nothing anymore, not
   * even with the real factory bundle of the same part, and no version can be restored.
   */
  it('Auslieferung über HTTP: ablegen, zurückholen, Werkszustand — alles gesperrt', async () => {
    const console = {
      application: { slug: 'core-console', name: 'Core Console' },
      httpConnectors: [{ name: 'core-admin', config: {} }],
    };
    const ablegen = `/apps/${BESTANDTEIL}/versions/from-bundle?title=Auslieferung`;
    expect(geschuetzt(await senden('POST', ablegen, console))).toBe(true);
    expect(geschuetzt(await senden('POST', `${ablegen}&origin=factory`, console))).toBe(true);
    const zurueck = `/apps/${BESTANDTEIL}/versions/42/restore`;
    expect(geschuetzt(await senden('POST', zurueck, { keepTitle: 'Stand vor' }))).toBe(true);
    expect(
      geschuetzt(await senden('POST', `/apps/${BESTANDTEIL}/factory`, { title: 'Seed' }))
    ).toBe(true);
  });
});

describe('Betreiber-Wege bleiben offen', () => {
  it.each(
    BESTANDTEIL_ROUTEN.filter((e) => e.schutz.art === 'betreiber').map(
      (e) => [`${e.method} ${e.path}`, e] as const
    )
  )('%s', async (_name, e) => {
    const res = await senden(e.method, adresse(e.path), {});
    expect(res.body.code).not.toBe('SYSTEM_APP_PROTECTED');
  });
});
