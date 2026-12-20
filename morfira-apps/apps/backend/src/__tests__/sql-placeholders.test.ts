import { describe, it, expect } from 'vitest';
import {
  toPositionalParams,
  toNamedParams,
} from '../services/connectors/drivers/sql-placeholders.js';

describe('toPositionalParams (mysql)', () => {
  it('rewrites $n to ? and orders params by occurrence', () => {
    const { text, params } = toPositionalParams('SELECT * FROM t WHERE a = $1 AND b = $2', [
      'x',
      'y',
    ]);
    expect(text).toBe('SELECT * FROM t WHERE a = ? AND b = ?');
    expect(params).toEqual(['x', 'y']);
  });

  it('duplicates a value when its $n is used more than once', () => {
    const { text, params } = toPositionalParams('SELECT $1 WHERE a = $1 OR b = $2', ['v1', 'v2']);
    expect(text).toBe('SELECT ? WHERE a = ? OR b = ?');
    expect(params).toEqual(['v1', 'v1', 'v2']);
  });

  it('leaves a param-less query untouched', () => {
    expect(toPositionalParams('SELECT 1', [])).toEqual({ text: 'SELECT 1', params: [] });
  });
});

describe('toNamedParams (mssql)', () => {
  it('rewrites $n to @pN', () => {
    expect(toNamedParams('SELECT * FROM t WHERE a = $1 AND b = $2')).toBe(
      'SELECT * FROM t WHERE a = @p1 AND b = @p2'
    );
  });

  it('leaves a param-less query untouched', () => {
    expect(toNamedParams('SELECT 1')).toBe('SELECT 1');
  });
});
