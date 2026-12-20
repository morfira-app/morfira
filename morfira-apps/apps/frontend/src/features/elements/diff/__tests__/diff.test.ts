// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { computeLineDiff, diffStats, pickPath, toDiffText } from '../diff.js';

describe('computeLineDiff', () => {
  it('marks unchanged lines as same', () => {
    expect(computeLineDiff('a\nb', 'a\nb')).toEqual([
      { type: 'same', text: 'a' },
      { type: 'same', text: 'b' },
    ]);
  });

  it('detects an inserted and a removed line around a kept one', () => {
    // before: a, b ; after: a, c → b removed, c added, a kept.
    expect(computeLineDiff('a\nb', 'a\nc')).toEqual([
      { type: 'same', text: 'a' },
      { type: 'del', text: 'b' },
      { type: 'add', text: 'c' },
    ]);
  });

  it('handles a pure insertion (empty before)', () => {
    expect(computeLineDiff('', 'x\ny')).toEqual([
      { type: 'add', text: 'x' },
      { type: 'add', text: 'y' },
    ]);
  });

  it('handles a pure deletion (empty after)', () => {
    expect(computeLineDiff('x\ny', '')).toEqual([
      { type: 'del', text: 'x' },
      { type: 'del', text: 'y' },
    ]);
  });

  it('keeps a common subsequence and only diffs the middle', () => {
    const lines = computeLineDiff('1\n2\n3\n4', '1\n9\n3\n4');
    expect(lines.map((l) => `${l.type}:${l.text}`)).toEqual([
      'same:1',
      'del:2',
      'add:9',
      'same:3',
      'same:4',
    ]);
  });
});

describe('diffStats', () => {
  it('counts added and removed lines', () => {
    expect(diffStats(computeLineDiff('a\nb\nc', 'a\nx\nc\nd'))).toEqual({ added: 2, removed: 1 });
  });
});

describe('pickPath', () => {
  it('returns the value unchanged for an empty path', () => {
    expect(pickPath({ a: 1 }, undefined)).toEqual({ a: 1 });
    expect(pickPath({ a: 1 }, '')).toEqual({ a: 1 });
  });

  it('descends a dot-path (e.g. an http_request envelope)', () => {
    const env = { status: 200, ok: true, body: { version: 2, snapshot: { body: 'v2' } } };
    expect(pickPath(env, 'body.snapshot')).toEqual({ body: 'v2' });
  });

  it('returns undefined when a segment is missing or the value is not an object', () => {
    expect(pickPath({ a: 1 }, 'b.c')).toBeUndefined();
    expect(pickPath('x', 'body')).toBeUndefined();
  });
});

describe('toDiffText', () => {
  it('returns strings verbatim and pretty-prints objects', () => {
    expect(toDiffText('hi')).toBe('hi');
    expect(toDiffText({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(toDiffText(null)).toBe('');
    expect(toDiffText(undefined)).toBe('');
  });
});
