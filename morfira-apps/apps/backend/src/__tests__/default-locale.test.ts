import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * ADR 0589: the instance default language, the person's own choice, and one place that knows the
 * fallback.
 *
 * - `DEFAULT_LOCALE` is a two-letter code, `de` when missing or empty (existing instances keep their
 *   language after an upgrade), anything else stops the start.
 * - `GET /api/branding` carries the instance default and the person's own choice; `PUT
 *   /api/branding/locale` stores the choice — for the signed-in person only, never for a name in the
 *   request.
 * - `GET /api/auth/providers` names the default before anyone signs in.
 * - Guard: no fixed `'de'` as a language fallback outside `services/locale.ts`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { loadConfig } = await import('../config.js');
const { normalizeLocale, userLocale, storedUserLocale, setUserLocale } =
  await import('../services/locale.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 7,
  username: 'anna',
  displayName: 'Anna',
  domain: 'x',
  roles: [],
  isAdmin: false,
  isSuperAdmin: false,
});

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('DEFAULT_LOCALE (config)', () => {
  it('is de when missing or empty', () => {
    expect(loadConfig({}).defaultLocale).toBe('de');
    expect(loadConfig({ DEFAULT_LOCALE: '' }).defaultLocale).toBe('de');
  });

  it('takes a two-letter code', () => {
    expect(loadConfig({ DEFAULT_LOCALE: 'en' }).defaultLocale).toBe('en');
  });

  it('rejects anything else instead of guessing', () => {
    expect(() => loadConfig({ DEFAULT_LOCALE: 'EN' })).toThrow();
    expect(() => loadConfig({ DEFAULT_LOCALE: 'eng' })).toThrow();
    expect(() => loadConfig({ DEFAULT_LOCALE: 'en-GB' })).toThrow();
  });
});

describe('services/locale', () => {
  it('normalizes a language code and rejects the rest', () => {
    expect(normalizeLocale('en-GB')).toBe('en');
    expect(normalizeLocale(' DE ')).toBe('de');
    expect(normalizeLocale('')).toBeNull();
    expect(normalizeLocale('1x')).toBeNull();
    expect(normalizeLocale(undefined)).toBeNull();
  });

  it('uses the stored choice, otherwise the instance default', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ locale: 'en' }] });
    expect(await userLocale('anna')).toBe('en');
    queryMock.mockResolvedValueOnce({ rows: [] });
    expect(await userLocale('bernd')).toBe('de');
    expect(queryMock.mock.calls[0]?.[1]).toEqual(['anna']);
  });

  it('a malformed stored value counts as no choice', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ locale: null }] });
    expect(await storedUserLocale('anna')).toBeNull();
  });

  it('stores with an upsert and forgets with NULL', async () => {
    await setUserLocale('anna', 'en');
    expect(String(queryMock.mock.calls[0]?.[0])).toMatch(/ON CONFLICT \(person\)/);
    expect(queryMock.mock.calls[0]?.[1]).toEqual(['anna', 'en']);
    await setUserLocale('anna', null);
    expect(String(queryMock.mock.calls[1]?.[0])).toMatch(/SET locale = NULL/);
  });
});

describe('GET /api/branding carries the language settings', () => {
  it('names the instance default and the person’s own choice', async () => {
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve(
        /user_preference/.test(sql) ? { rows: [{ locale: 'en' }] } : { rows: [], rowCount: 0 }
      )
    );
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.locale).toEqual({
      default: 'de',
      user: 'en',
      region: 'DE',
      currency: 'EUR',
    });
    const frage = queryMock.mock.calls.find((c) => /user_preference/.test(String(c[0])));
    expect(frage?.[1]).toEqual(['anna']);
  });
});

describe('PUT /api/branding/locale', () => {
  it('requires authentication', async () => {
    const res = await request(app).put('/api/branding/locale').send({ locale: 'en' });
    expect(res.status).toBe(401);
  });

  it('stores the choice for the signed-in person only', async () => {
    const res = await request(app)
      .put('/api/branding/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale: 'en', person: 'bernd' });
    expect(res.status).toBe(200);
    const schreiben = queryMock.mock.calls.find((c) =>
      /INSERT INTO app.user_preference/.test(String(c[0]))
    );
    expect(schreiben?.[1]).toEqual(['anna', 'en']);
  });

  it('null forgets the choice', async () => {
    const res = await request(app)
      .put('/api/branding/locale')
      .set('Authorization', `Bearer ${token}`)
      .send({ locale: null });
    expect(res.status).toBe(200);
    expect(queryMock.mock.calls.some((c) => /SET locale = NULL/.test(String(c[0])))).toBe(true);
  });

  it('rejects a malformed code', async () => {
    for (const locale of ['EN', 'english', 'en-GB', 5]) {
      const res = await request(app)
        .put('/api/branding/locale')
        .set('Authorization', `Bearer ${token}`)
        .send({ locale });
      expect(res.status).toBe(400);
    }
    expect(queryMock.mock.calls.some((c) => /user_preference/.test(String(c[0])))).toBe(false);
  });
});

describe('GET /api/auth/providers names the default before sign-in', () => {
  it('carries defaultLocale', async () => {
    const res = await request(app).get('/api/auth/providers');
    expect(res.status).toBe(200);
    expect(res.body.data.defaultLocale).toBe('de');
  });
});

describe('Guard: no fixed language fallback outside services/locale.ts', () => {
  const SRC = resolve(import.meta.dirname, '..');
  // Exceptions with a reason. The e-invoice view renders its fixed German labels — its locale is
  // the language of those labels, not a fallback.
  const AUSNAHMEN = new Set(['services/locale.ts', 'services/e-invoice/read/view.ts']);
  // A language fallback: `LOCALE … = 'de'`, `locale || 'de'`, `?? 'de'` on a locale, `LOCALE: 'de'`.
  const MUSTER = /\b\w*locale\w*\s*(?:=|:|\|\||\?\?)\s*['"]de['"]|(?:\|\||\?\?)\s*['"]de['"]/i;

  function dateien(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const pfad = join(dir, name);
      if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : dateien(pfad);
      return pfad.endsWith('.ts') ? [pfad] : [];
    });
  }

  it('finds none', () => {
    const treffer: string[] = [];
    for (const datei of dateien(SRC)) {
      const rel = relative(SRC, datei);
      if (AUSNAHMEN.has(rel)) continue;
      readFileSync(datei, 'utf8')
        .split('\n')
        .forEach((zeile, i) => {
          const ohneKommentar = zeile.replace(/\/\/.*$/, '');
          if (MUSTER.test(ohneKommentar)) treffer.push(`${rel}:${i + 1}: ${zeile.trim()}`);
        });
    }
    expect(treffer).toEqual([]);
  });

  it('would catch the old fallbacks (counter-check)', () => {
    for (const alt of [
      "const DEFAULT_LOCALE = 'de';",
      "const locale = opts.context.sys.LOCALE || 'de';",
      "    sys: { LOCALE: 'de' },",
      "return candidate ?? 'de';",
    ]) {
      expect(MUSTER.test(alt), alt).toBe(true);
    }
    expect(MUSTER.test("if (fmt === 'de') return x;")).toBe(false);
    expect(MUSTER.test("reading === 'de' ? 'de' : 'iso'")).toBe(false);
  });
});

describe('Region and currency of the instance (ADR 0590)', () => {
  it('DEFAULT_REGION is a country code, DE when missing or empty', () => {
    expect(loadConfig({}).defaultRegion).toBe('DE');
    expect(loadConfig({ DEFAULT_REGION: '' }).defaultRegion).toBe('DE');
    expect(loadConfig({ DEFAULT_REGION: 'IE' }).defaultRegion).toBe('IE');
    for (const bad of ['de', 'DEU', 'de-DE'])
      expect(() => loadConfig({ DEFAULT_REGION: bad })).toThrow();
  });

  it('DEFAULT_CURRENCY is a currency code, EUR when missing or empty', () => {
    expect(loadConfig({}).defaultCurrency).toBe('EUR');
    expect(loadConfig({ DEFAULT_CURRENCY: 'CHF' }).defaultCurrency).toBe('CHF');
    for (const bad of ['eur', 'EURO', '€'])
      expect(() => loadConfig({ DEFAULT_CURRENCY: bad })).toThrow();
  });

  it('formatLocale combines the language with the region', async () => {
    const { formatLocale } = await import('../services/locale.js');
    expect(formatLocale('en')).toBe('en-DE');
    expect(formatLocale('de', 'AT')).toBe('de-AT');
  });
});
