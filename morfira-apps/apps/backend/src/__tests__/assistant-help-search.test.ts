import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { searchPageHelp } from '../services/assistant/help-search.js';

/**
 * Usage questions are answered by this app's **page help**, not the builder help: the user
 * asks “wie trage ich einen Urlaubstag ein?” (how do I enter a vacation day?), not “was ist ein record-form?” (what is a record-form?).
 */

const treffer = (over: Record<string, unknown> = {}) => ({
  slug: 'urlaub',
  title: 'Urlaub beantragen',
  help: 'Tragen Sie Datum und Grund ein und klicken Sie auf Absenden.',
  ...over,
});

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
});

describe('searchPageHelp', () => {
  it('sucht in den Seiten-Hilfen genau dieser App', async () => {
    query.mockResolvedValueOnce({ rows: [treffer()] });
    const hits = await searchPageHelp(7, 'urlaub eintragen', 'alle');
    expect(hits).toEqual([
      {
        slug: 'urlaub',
        title: 'Urlaub beantragen',
        help: 'Tragen Sie Datum und Grund ein und klicken Sie auf Absenden.',
      },
    ]);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("p.meta->>'help'");
    expect(sql).toContain('app_id = $1');
    expect(params?.[0]).toBe(7);
  });

  it('stemmt deutsch und englisch — Seitenhilfen tragen beide Sprachen (AP6)', async () => {
    query.mockResolvedValueOnce({ rows: [treffer()] });
    await searchPageHelp(7, 'invoices', 'alle');
    const [sql] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("plainto_tsquery('german', $2)");
    expect(sql).toContain("plainto_tsquery('english', $2)");
  });

  it('fällt auf eine Teilstring-Suche zurück, wenn die Volltextsuche nichts findet', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [treffer({ slug: 'faq' })] });
    const hits = await searchPageHelp(7, 'absenden', 'alle');
    expect(hits[0]?.slug).toBe('faq');
    expect(String((query.mock.calls[1] as [string, unknown[]])[0])).toContain('ILIKE');
  });

  it('listet die vorhandenen Hilfen, wenn gar nichts passt — „welche Hilfe gibt es?" ist eine Frage', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [treffer()] });
    const hits = await searchPageHelp(7, 'völlig unbekannt', 'alle');
    expect(hits).toHaveLength(1);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('überspringt die Suche bei zu kurzem Begriff und listet direkt', async () => {
    query.mockResolvedValueOnce({ rows: [treffer()] });
    await searchPageHelp(7, 'a', 'alle');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('kappt einen überlangen Hilfetext — er reist in jedem Turn erneut mit', async () => {
    query.mockResolvedValueOnce({ rows: [treffer({ help: 'x'.repeat(4000) })] });
    const hits = await searchPageHelp(7, 'urlaub', 'alle');
    expect(hits[0]?.help.endsWith('…')).toBe(true);
    expect(hits[0]?.help.length).toBeLessThanOrEqual(1201);
  });

  it('nimmt den Slug als Titel, wenn keiner gepflegt ist', async () => {
    query.mockResolvedValueOnce({ rows: [treffer({ title: null })] });
    expect((await searchPageHelp(7, 'urlaub', 'alle'))[0]?.title).toBe('urlaub');
  });

  it('begrenzt die Trefferzahl', async () => {
    query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    await searchPageHelp(7, 'urlaub', 'alle', 99);
    expect((query.mock.calls[0] as [string, unknown[]])[1][2]).toBe(10);
  });
});
