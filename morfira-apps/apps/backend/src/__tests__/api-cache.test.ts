import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { performHttpRequest } = vi.hoisted(() => ({ performHttpRequest: vi.fn() }));
vi.mock('../services/http-fetch.js', () => ({ performHttpRequest }));

import type { ContextTree } from '@morfira/types';
import {
  apiCacheKey,
  readApiCache,
  writeApiCache,
  clearApiCache,
  apiCacheSize,
} from '../services/data-sources/sources/api-cache.js';
const { runDataSourceQuery } = await import('../services/data-source.js');

function ctx(appId = 1): ContextTree {
  return {
    sys: {},
    user: { IS_ADMIN: true },
    app: { APP_ID: appId, APP_NAME: 'x' },
    page: { PAGE_ID: 0, elements: {} },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

const basis = {
  appId: 1,
  method: 'GET',
  url: 'https://example.com/s?q=matrix',
  headers: { Authorization: 'Bearer GEHEIM' },
  body: undefined,
};

/** ADR 0116 — `cacheSeconds` was in the schema and read nowhere. */
describe('apiCacheKey', () => {
  it('gleiche Anfrage, gleicher Schlüssel', () => {
    expect(apiCacheKey(basis)).toBe(apiCacheKey({ ...basis }));
  });

  it('trennt Apps — dieselbe Adresse mit anderem Zugang ist eine andere Frage', () => {
    expect(apiCacheKey({ ...basis, appId: 2 })).not.toBe(apiCacheKey(basis));
  });

  it('trennt nach Adresse, Methode, Kopfzeilen und Rumpf', () => {
    expect(apiCacheKey({ ...basis, url: basis.url + 'x' })).not.toBe(apiCacheKey(basis));
    expect(apiCacheKey({ ...basis, method: 'POST' })).not.toBe(apiCacheKey(basis));
    expect(apiCacheKey({ ...basis, headers: { Authorization: 'Bearer ANDERS' } })).not.toBe(
      apiCacheKey(basis)
    );
    expect(apiCacheKey({ ...basis, body: '{"a":1}' })).not.toBe(apiCacheKey(basis));
  });

  it('das Geheimnis steht nicht im Klartext im Schlüssel', () => {
    expect(apiCacheKey(basis)).not.toContain('GEHEIM');
    expect(apiCacheKey(basis)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('die Reihenfolge der Kopfzeilen ändert den Schlüssel nicht', () => {
    const a = apiCacheKey({ ...basis, headers: { A: '1', B: '2' } });
    const b = apiCacheKey({ ...basis, headers: { B: '2', A: '1' } });
    expect(a).toBe(b);
  });
});

describe('Ablage und Ablauf', () => {
  beforeEach(() => clearApiCache());

  it('gibt Abgelegtes zurück und vergisst es nach Ablauf', () => {
    const t0 = 1_000_000;
    writeApiCache('k', [{ id: 1 }], 60, t0);
    expect(readApiCache('k', t0 + 59_000)).toEqual([{ id: 1 }]);
    expect(readApiCache('k', t0 + 60_001)).toBeUndefined();
  });

  it('0 Sekunden heißt: nicht ablegen', () => {
    writeApiCache('k', [{ id: 1 }], 0);
    expect(apiCacheSize()).toBe(0);
  });

  it('gibt eine Kopie heraus — sonst trüge der zweite Treffer die Spalten des ersten', () => {
    // `applyFunctionColumns` writes computed columns **into the rows** (ADR 0073).
    writeApiCache('k', [{ id: 1 }], 60);
    const erst = readApiCache('k') as Record<string, unknown>[];
    erst[0]!['berechnet'] = 'x';
    expect(readApiCache('k')).toEqual([{ id: 1 }]);
  });

  it('legt eine Kopie ab — eine spätere Änderung am Original färbt nicht ab', () => {
    const rows = [{ id: 1 }] as Record<string, unknown>[];
    writeApiCache('k', rows, 60);
    rows[0]!['berechnet'] = 'x';
    expect(readApiCache('k')).toEqual([{ id: 1 }]);
  });

  it('wächst nicht unbegrenzt', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 260; i++) writeApiCache(`k${i}`, [{ i }], 60, t0);
    expect(apiCacheSize()).toBeLessThanOrEqual(200);
  });
});

describe('die api-Quelle nutzt den Speicher', () => {
  beforeEach(() => {
    clearApiCache();
    performHttpRequest.mockReset();
    performHttpRequest.mockResolvedValue({
      status: 200,
      ok: true,
      body: [{ title: 'Matrix' }],
      headers: {},
    });
  });

  const quelle = (extra: Record<string, unknown> = {}) => ({
    type: 'api',
    endpoint: 'https://example.com/s',
    ...extra,
  });

  it('fragt dieselbe Adresse innerhalb der Zeit nur einmal', async () => {
    const ds = quelle({ cacheSeconds: 60 });
    await runDataSourceQuery(ds, ctx(), true);
    const zweite = await runDataSourceQuery(ds, ctx(), true);
    expect(performHttpRequest).toHaveBeenCalledOnce();
    expect(zweite.rows).toEqual([{ title: 'Matrix' }]);
  });

  it('ohne cacheSeconds geht jeder Aufruf hinaus (Bestandsverhalten)', async () => {
    await runDataSourceQuery(quelle(), ctx(), true);
    await runDataSourceQuery(quelle(), ctx(), true);
    expect(performHttpRequest).toHaveBeenCalledTimes(2);
  });

  it('trennt die Apps', async () => {
    const ds = quelle({ cacheSeconds: 60 });
    await runDataSourceQuery(ds, ctx(1), true);
    await runDataSourceQuery(ds, ctx(2), true);
    expect(performHttpRequest).toHaveBeenCalledTimes(2);
  });

  it('der Probelauf umgeht den Speicher — er soll die Quelle zeigen, nicht die Kopie', async () => {
    const ds = quelle({ cacheSeconds: 60 });
    await runDataSourceQuery(ds, ctx(), true); // fills the cache
    // `bypassCache`, not `collectDebug` (ADR 0143): bypassing is an intent of its own.
    await runDataSourceQuery(ds, ctx(), true, true, true, true);
    expect(performHttpRequest).toHaveBeenCalledTimes(2);
  });

  it('legt nichts ab, was der Probelauf geholt hat', async () => {
    await runDataSourceQuery(quelle({ cacheSeconds: 60 }), ctx(), true, true, true, true);
    expect(apiCacheSize()).toBe(0);
  });

  /**
   * ADR 0143 — the partial revision of ADR 0116. Inspection mode bypassed the cache without anyone
   * wanting it: a hit was by construction never visible, and the mode thus showed
   * something different from what the user saw.
   */
  it('der Inspektionsmodus nutzt den Speicher — und sagt es', async () => {
    const ds = quelle({ cacheSeconds: 60 });
    await runDataSourceQuery(ds, ctx(), true); // fills the cache
    const zweite = await runDataSourceQuery(ds, ctx(), true, true); // collectDebug allein
    expect(performHttpRequest).toHaveBeenCalledOnce();
    expect(zweite.debug?.cacheHit).toBe(true);
    expect(zweite.rows).toEqual([{ title: 'Matrix' }]);
  });

  it('ein abgelehnter Abruf hallt nicht nach', async () => {
    performHttpRequest.mockResolvedValue({
      status: 401,
      ok: false,
      body: { status_message: 'Invalid API key' },
      headers: {},
    });
    const ds = quelle({ cacheSeconds: 60 });
    await expect(runDataSourceQuery(ds, ctx(), true)).rejects.toThrow('HTTP 401');
    expect(apiCacheSize()).toBe(0);
  });
});
