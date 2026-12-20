import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0193 — targets for “Teilen” (share) from the phone. A page reports itself (`meta.shareTarget`);
 * only what the user may also open is listed.
 */
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({ pool: { query: queryMock, on: vi.fn() } }));
const { listShareTargets } = await import('../services/share-targets.js');

const zeile = (over: Record<string, unknown>) => ({
  app_slug: 'wissen',
  app_name: 'Wissen',
  page_slug: 'teilen',
  title: 'Geteiltes',
  role: 'viewer',
  ...over,
});

beforeEach(() => queryMock.mockReset());

describe('listShareTargets', () => {
  it('nennt App und Seite — unter dem Kürzel, das die App wirklich hat', async () => {
    queryMock.mockResolvedValue({ rows: [zeile({ app_slug: 'notizen' })] });
    expect(await listShareTargets({ username: 'alice', isAdmin: false })).toEqual([
      { appSlug: 'notizen', appName: 'Wissen', pageSlug: 'teilen', title: 'Geteiltes' },
    ]);
    expect(String(queryMock.mock.calls[0]?.[0])).toContain("p.meta->>'shareTarget' = 'true'");
  });

  it('lässt Apps aus, in denen der Nutzer keine Rolle hat — auch ohne jede Zuweisung (ADR 0299)', async () => {
    queryMock.mockResolvedValue({
      rows: [zeile({ role: null }), zeile({ app_slug: 'b', role: 'viewer' })],
    });
    const ziele = await listShareTargets({ username: 'alice', isAdmin: false });
    expect(ziele.map((z) => z.appSlug)).toEqual(['b']);
  });

  it('die Core-Verwaltung ist kein Ziel — sie wohnt in der Verwaltung (ADR 0452); Wissen bleibt eins (ADR 0453)', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await listShareTargets({ username: 'root', isAdmin: true });
    const [sql, werte] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('a.system_key <> ALL($2::text[])');
    // The phone's share target lives in Knowledge (`/wissen/teilen`) — it must not drop out.
    expect(werte[1]).toEqual(['core-verwaltung']);
  });

  it('ein globaler Admin sieht jedes Ziel', async () => {
    queryMock.mockResolvedValue({ rows: [zeile({ role: null })] });
    expect(await listShareTargets({ username: 'root', isAdmin: true })).toHaveLength(1);
  });
});
