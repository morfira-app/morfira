import { describe, it, expect, vi } from 'vitest';

/** ADR 0569 (E19): who belongs to a group, and when a taint ends the reach. */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));

const { gruppenSetzen, nichtMehrBefleckt, REICHWEITE_MAX } =
  await import('../services/vorlagen.js');

const v = (id: number, over: Record<string, unknown> = {}) =>
  ({
    id,
    actionId: 12,
    coreLauf: 'lauf-1',
    fuerPerson: 'anna',
    stand: 'wartet',
    befleckt: [],
    ...over,
  }) as never;

describe('Gruppen gleicher Vorlagen eines Laufs', () => {
  it('nur gleiche Aktion, gleicher Lauf, eigene Person, wartend — erst ab zwei', () => {
    const liste = gruppenSetzen(
      [
        v(1),
        v(2),
        v(3, { actionId: 13 }),
        v(4, { coreLauf: 'lauf-2' }),
        v(5, { fuerPerson: 'bernd' }),
        v(6, { coreLauf: null }),
      ],
      { username: 'anna' }
    ) as Array<{ id: number; gruppe?: { anzahl: number } }>;
    expect(liste.map((x) => [x.id, x.gruppe?.anzahl ?? 0])).toEqual([
      [1, 2],
      [2, 2],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
    ]);
  });

  it('die Anzahl ist gedeckelt', () => {
    const viele = Array.from({ length: REICHWEITE_MAX + 5 }, (_, i) => v(i + 1));
    const liste = gruppenSetzen(viele, { username: 'anna' }) as Array<{
      gruppe?: { anzahl: number };
    }>;
    expect(liste[0]!.gruppe!.anzahl).toBe(REICHWEITE_MAX);
  });

  it('mehr Befleckung als an der Vorlage, an der freigegeben wird, beendet die Reichweite', () => {
    const anker = { befleckt: ['werkzeug:a'] };
    expect(nichtMehrBefleckt({ befleckt: [] }, anker)).toBe(true);
    expect(nichtMehrBefleckt({ befleckt: ['werkzeug:a'] }, anker)).toBe(true);
    expect(nichtMehrBefleckt({ befleckt: ['werkzeug:a', 'verlauf'] }, anker)).toBe(false);
  });
});
