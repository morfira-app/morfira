import { describe, it, expect, vi } from 'vitest';
import type { Request } from 'express';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { resolveLocale } = await import('../middleware/auth.js');

function reqWith(acceptLanguage?: string): Request {
  return { headers: acceptLanguage ? { 'accept-language': acceptLanguage } : {} } as Request;
}

describe('resolveLocale (G6 — keine Sprach-Whitelist im Backend)', () => {
  it('normalizes region tags to the two-letter language', () => {
    expect(resolveLocale(reqWith('de-DE,de;q=0.9'))).toBe('de');
    expect(resolveLocale(reqWith('en-US'))).toBe('en');
  });

  it('accepts any well-formed ISO-639-1 code (third language without backend change)', () => {
    expect(resolveLocale(reqWith('fr-FR'))).toBe('fr');
    expect(resolveLocale(reqWith('es'))).toBe('es');
  });

  it('falls back to the default for missing or malformed headers', () => {
    expect(resolveLocale(reqWith())).toBe('de');
    expect(resolveLocale(reqWith('123'))).toBe('de');
    expect(resolveLocale(reqWith('<script>'))).toBe('de');
  });
});
