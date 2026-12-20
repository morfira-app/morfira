// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { emptyReason, hasDataSource } from '../EmptyState.js';

/**
 * The distinction that the speaking empty state is about: **“nie verbunden” (never connected) is not the
 * same as “nichts gefunden” (nothing found).** Before, both cases carried the same sentence (“Keine Daten
 * vorhanden”) — and in the more frequent of the two cases it is plainly wrong, because no data was
 * ever requested.
 */

const el = (data_source: unknown) => ({ data_source }) as Parameters<typeof hasDataSource>[0];

describe('hasDataSource', () => {
  it('accepts a configured source', () => {
    expect(hasDataSource(el({ type: 'record', collection: 'kontakte' }))).toBe(true);
  });

  it('rejects null, undefined and an empty object', () => {
    expect(hasDataSource(el(null))).toBe(false);
    expect(hasDataSource(el(undefined))).toBe(false);
    expect(hasDataSource(el({}))).toBe(false);
  });

  it('rejects an empty type (the shape a half-configured element leaves behind)', () => {
    expect(hasDataSource(el({ type: '' }))).toBe(false);
  });

  it('rejects a non-string type', () => {
    expect(hasDataSource(el({ type: 42 }))).toBe(false);
  });
});

describe('emptyReason', () => {
  it('reports a missing source as "no-source" — nothing was ever queried', () => {
    expect(emptyReason(el(null))).toBe('no-source');
  });

  it('reports an empty result of a configured source as "no-rows"', () => {
    expect(emptyReason(el({ type: 'record' }))).toBe('no-rows');
  });

  it('distinguishes an active filter from a genuinely empty source', () => {
    expect(emptyReason(el({ type: 'record' }), { hasActiveFilter: true })).toBe('filtered');
  });

  it('keeps "no-source" even with an active filter — the cause is upstream', () => {
    expect(emptyReason(el(null), { hasActiveFilter: true })).toBe('no-source');
  });
});
