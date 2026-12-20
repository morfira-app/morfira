import { describe, it, expect } from 'vitest';
import { stripEmptyQueryParams } from '../services/data-sources/sources/query-params.js';

describe('stripEmptyQueryParams (F6)', () => {
  it('drops a single empty param and the now-orphaned ?', () => {
    expect(stripEmptyQueryParams('https://x/api/agents?agent=')).toBe('https://x/api/agents');
  });

  it('drops only the empty params, keeps the filled ones', () => {
    expect(stripEmptyQueryParams('https://x/l?limit=&agent=a7&window=')).toBe(
      'https://x/l?agent=a7'
    );
  });

  it('leaves a URL without a query string untouched', () => {
    expect(stripEmptyQueryParams('https://x/api/agents')).toBe('https://x/api/agents');
  });

  it('keeps a fully-populated query verbatim (no re-encoding)', () => {
    const u = 'https://x/s?q=a%20b&n=3';
    expect(stripEmptyQueryParams(u)).toBe(u);
  });

  it('keeps a bare flag without an = sign', () => {
    expect(stripEmptyQueryParams('https://x/s?verbose&agent=')).toBe('https://x/s?verbose');
  });

  it('preserves a trailing #hash fragment', () => {
    expect(stripEmptyQueryParams('https://x/s?agent=&x=1#frag')).toBe('https://x/s?x=1#frag');
  });
});
