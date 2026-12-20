// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { sseRowsFrom } from '../use-sse-rows.js';

describe('sseRowsFrom (B6)', () => {
  it('selects the array at rootPath from a pushed payload', () => {
    const payload = { logs: [{ ts: '1' }], runs: [{ id: 'a' }, { id: 'b' }] };
    expect(sseRowsFrom(payload, 'runs')).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(sseRowsFrom(payload, 'logs')).toEqual([{ ts: '1' }]);
  });

  it('wraps a single object into one row and empties non-objects', () => {
    expect(sseRowsFrom({ a: 1 }, undefined)).toEqual([{ a: 1 }]);
    expect(sseRowsFrom({ x: { k: 1 } }, 'x')).toEqual([{ k: 1 }]);
    expect(sseRowsFrom('nope', undefined)).toEqual([]);
    expect(sseRowsFrom({ a: 1 }, 'missing')).toEqual([]);
  });

  it('descends a nested dot-path', () => {
    expect(sseRowsFrom({ data: { items: [1, 2] } }, 'data.items')).toEqual([1, 2]);
  });
});
