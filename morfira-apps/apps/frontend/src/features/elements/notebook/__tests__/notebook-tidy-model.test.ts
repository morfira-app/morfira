// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { BULK_MAX, bulkInChunks, chunk, sweepAll, toggle } from '../notebook-tidy-model.js';

/** Tidying up (ADR 0504): selection, batches, loops — every rule with a counter-check. */

describe('Auswahl und Portionen', () => {
  it('an- und abwählen, ohne die alte Menge zu ändern', () => {
    const a = new Set(['x']);
    expect([...toggle(a, 'y')]).toEqual(['x', 'y']);
    expect([...toggle(a, 'x')]).toEqual([]);
    expect([...a]).toEqual(['x']);
  });

  it('teilt in Portionen der Servergrenze', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
  });

  it('eine große Auswahl geht in Portionen zu höchstens 50 und sammelt alles ein', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `n${i}`);
    const send = vi.fn((part: string[]) =>
      Promise.resolve({
        done: part.filter((id) => id !== 'n7'),
        failed: part.includes('n7') ? [{ id: 'n7', title: 'N7', code: 'X', message: 'm' }] : [],
      })
    );
    const r = await bulkInChunks(ids, send);
    expect(send.mock.calls.map((c) => c[0].length)).toEqual([BULK_MAX, BULK_MAX, 20]);
    expect(r.done).toHaveLength(119);
    expect(r.failed.map((f) => f.id)).toEqual(['n7']);
  });
});

describe('Umbenennen über den Bereich', () => {
  it('fragt, bis nichts mehr übrig ist, und nennt jede gescheiterte Seite einmal', async () => {
    const krumm = { id: 'k', title: 'Krumm', code: 'TAG_UNPROVEN', message: 'm' };
    const step = vi
      .fn()
      .mockResolvedValueOnce({ changed: 25, remaining: 30, failed: [krumm] })
      .mockResolvedValueOnce({ changed: 25, remaining: 5, failed: [krumm] })
      .mockResolvedValueOnce({ changed: 5, remaining: 0, failed: [krumm] });
    const r = await sweepAll(step);
    expect(step).toHaveBeenCalledTimes(3);
    expect(r).toEqual({ changed: 55, failed: [krumm] });
  });

  it('Gegenprobe: ohne Fortschritt hört es auf, statt endlos zu fragen', async () => {
    const step = vi.fn().mockResolvedValue({ changed: 0, remaining: 3, failed: [] });
    await sweepAll(step);
    expect(step).toHaveBeenCalledTimes(1);
  });
});
