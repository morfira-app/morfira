import { pool } from '../db/pool.js';
import { config } from '../config.js';

/**
 * The one place that knows which language applies when nothing more specific is known (ADR 0589).
 *
 * Order for a person: their stored choice (`app.user_preference`) → the language their browser sends
 * (`Accept-Language`, only where a request exists) → the instance default (`DEFAULT_LOCALE`). The
 * backend keeps no list of supported languages (ADR 0026, G6) — it checks the format only; an
 * unknown language falls back through `localizeDeep` like any missing translation.
 */

const LOCALE_RE = /^[a-z]{2}$/;

/** A two-letter language code, or `null` for anything else (case is normalized). */
export function normalizeLocale(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().slice(0, 2).toLowerCase();
  return LOCALE_RE.test(code) ? code : null;
}

/** The instance default — the fallback wherever neither the person nor the request names a language. */
export function instanceDefaultLocale(): string {
  return config.defaultLocale;
}

/** The region of the instance (ISO 3166-1 alpha-2) — how dates and numbers look (ADR 0590). */
export function instanceRegion(): string {
  return config.defaultRegion;
}

/** The currency of amounts that carry none of their own (ISO 4217, ADR 0590). */
export function instanceCurrency(): string {
  return config.defaultCurrency;
}

/**
 * The locale for formatting: interface language plus region (`en` + `DE` → `en-DE`). `Intl` knows
 * such combinations or falls back sensibly; the language alone (`en`) would mean US formats.
 */
export function formatLocale(language: string, region: string = instanceRegion()): string {
  return `${language}-${region}`;
}

/** The language a person chose explicitly, or `null` if they never did. */
export async function storedUserLocale(username: string): Promise<string | null> {
  const { rows } = await pool.query<{ locale: string | null }>(
    'SELECT locale FROM app.user_preference WHERE person = $1',
    [username]
  );
  return normalizeLocale(rows[0]?.locale ?? null);
}

/**
 * The language to use for a person when no request is at hand (notifications, e-mail, push,
 * scheduled routines): their stored choice, otherwise the instance default.
 */
export async function userLocale(username: string): Promise<string> {
  return (await storedUserLocale(username)) ?? instanceDefaultLocale();
}

/** Store (or, with `null`, forget) a person's explicit choice. */
export async function setUserLocale(username: string, locale: string | null): Promise<void> {
  if (locale === null) {
    await pool.query(
      'UPDATE app.user_preference SET locale = NULL, updated_at = NOW() WHERE person = $1',
      [username]
    );
    return;
  }
  await pool.query(
    `INSERT INTO app.user_preference (person, locale) VALUES ($1, $2)
     ON CONFLICT (person) DO UPDATE SET locale = EXCLUDED.locale, updated_at = NOW()`,
    [username, locale]
  );
}
