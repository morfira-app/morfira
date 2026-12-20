// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  formatDuration,
  successRate,
  statusTone,
  bucketLabel,
  toCsv,
} from '../format.js';
import type { RunSummary } from '../types.js';

describe('formatDuration', () => {
  it('returns em dash for unknown', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(undefined)).toBe('—');
    expect(formatDuration(NaN)).toBe('—');
  });
  it('formats sub-second as ms', () => {
    expect(formatDuration(450)).toBe('450 ms');
  });
  it('formats seconds', () => {
    expect(formatDuration(2500)).toBe('2.5 s');
    expect(formatDuration(45_000)).toBe('45 s');
  });
  it('formats minutes and hours', () => {
    expect(formatDuration(90_000)).toBe('1 min 30 s');
    expect(formatDuration(3_900_000)).toBe('1 h 5 min');
  });
});

describe('successRate', () => {
  const base: RunSummary = { total: 0, success: 0, error: 0, running: 0, avgMs: 0 };
  it('is null when nothing finished', () => {
    expect(successRate({ ...base, running: 3 })).toBeNull();
  });
  it('rounds the rate over finished runs', () => {
    expect(successRate({ ...base, success: 3, error: 1 })).toBe(75);
  });
});

describe('statusTone', () => {
  it('maps known statuses to colour classes', () => {
    expect(statusTone('success')).toContain('green');
    expect(statusTone('error')).toContain('red');
    expect(statusTone('running')).toContain('blue');
    expect(statusTone('skipped')).toContain('gray');
  });
});

describe('bucketLabel', () => {
  it('falls back to the raw string for invalid dates', () => {
    expect(bucketLabel('not-a-date', '24h')).toBe('not-a-date');
  });
  it('produces a non-empty label for valid dates', () => {
    expect(bucketLabel('2026-06-16T10:00:00.000Z', '7d').length).toBeGreaterThan(0);
  });
});

describe('toCsv', () => {
  it('escapes commas, quotes and newlines', () => {
    const csv = toCsv(['a', 'b'], [['x,y', 'he said "hi"'], [1, null]]);
    expect(csv).toBe('a,b\n"x,y","he said ""hi"""\n1,');
  });
});
