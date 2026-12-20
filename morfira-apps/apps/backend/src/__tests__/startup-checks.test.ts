import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  collectStartupIssues,
  collectStartupWarnings,
  isPlaceholderSecret,
  isProductionEnv,
  MIN_SESSION_SECRET_LENGTH,
} from '../services/startup-checks.js';

const PROD_OK = {
  env: {
    NODE_ENV: 'production',
    JWT_SECRET: 'j'.repeat(40),
    COOKIE_SECRET: 'c'.repeat(40),
    CORS_ORIGIN: 'https://morfira.example.com',
  },
  authProviders: [{ type: 'oidc', configured: true }],
};

describe('collectStartupIssues (G8 startup guard)', () => {
  it('is silent outside production (dev defaults stay usable)', () => {
    expect(
      collectStartupIssues({
        env: { NODE_ENV: 'development' },
        authProviders: [{ type: 'local', configured: true }],
      })
    ).toEqual([]);
  });

  it('passes a fully configured production environment', () => {
    expect(collectStartupIssues(PROD_OK)).toEqual([]);
  });

  it('reports every missing or insecure mandatory value at once', () => {
    const issues = collectStartupIssues({
      env: { NODE_ENV: 'production', JWT_SECRET: 'change-me-in-production' },
      authProviders: [{ type: 'local', configured: true }],
    });
    expect(issues.some((i) => i.startsWith('JWT_SECRET'))).toBe(true);
    expect(issues.some((i) => i.startsWith('COOKIE_SECRET'))).toBe(true);
    expect(issues.some((i) => i.startsWith('CORS_ORIGIN'))).toBe(true);
    expect(issues.some((i) => i.includes("'local'"))).toBe(true);
    expect(issues).toHaveLength(4);
  });

  it('rejects an unconfigured non-local auth provider', () => {
    const issues = collectStartupIssues({
      ...PROD_OK,
      authProviders: [{ type: 'oidc', configured: false }],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('oidc');
  });

  // ADR 0280: local accounts are a productive path — the one for businesses without a directory service.
  it('lässt lokale Konten allein in Produktion zu', async () => {
    const { kontenAuthProvider } = await import('../services/auth/providers/konten.js');
    const issues = collectStartupIssues({
      ...PROD_OK,
      authProviders: [{ type: 'konten', configured: kontenAuthProvider.isConfigured() }],
    });
    expect(issues).toEqual([]);
  });

  it('accepts a local-admin-fallback plus a configured SSO provider', () => {
    // 'local' in the list is nevertheless forbidden in production — the protection applies per entry.
    const issues = collectStartupIssues({
      ...PROD_OK,
      authProviders: [
        { type: 'local', configured: true },
        { type: 'oidc', configured: true },
      ],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("'local'");
  });
});

// Audit S-13/S-17: the guard hung on `NODE_ENV === 'production'` — a typo switched it
// off completely, and the server ran with the dev secrets from the source. And `SECRETS_KEY`, on which
// every encrypted value of the instance hangs, had no check at all.
describe('isProductionEnv', () => {
  it('behandelt alles als Produktion, was nicht ausdrücklich Entwicklung ist', () => {
    expect(isProductionEnv('production')).toBe(true);
    expect(isProductionEnv('prod')).toBe(true); // the typo that switched the guard off
    expect(isProductionEnv('Production')).toBe(true);
    expect(isProductionEnv('staging')).toBe(true);
  });

  it('nimmt nur ausdrückliche Entwicklungs-Umgebungen aus', () => {
    expect(isProductionEnv('development')).toBe(false);
    expect(isProductionEnv('test')).toBe(false);
    // A **missing** variable stays development: `node index.js` without NODE_ENV is the
    // normal case on a development machine, and a startup ban for it would simply be wrong.
    // The case becomes visible anyway — via the warning (see below), not via an abort.
    expect(isProductionEnv(undefined)).toBe(false);
  });
});

describe('collectStartupWarnings', () => {
  it('meldet Dev-Defaults in jeder Umgebung', () => {
    const warnings = collectStartupWarnings({ JWT_SECRET: 'dev-secret-change-in-production' });
    expect(warnings.some((w) => w.includes('JWT_SECRET'))).toBe(true);
    expect(warnings.some((w) => w.includes('COOKIE_SECRET'))).toBe(true);
    expect(warnings[0]).toContain('Platzhalter');
    expect(
      collectStartupWarnings({ JWT_SECRET: 'dev-secret-change-in-production' }, 'en')[0]
    ).toContain('placeholder');
  });

  it('meldet in Produktion fehlende Pflichtwerte in der Sprache des Betriebs', () => {
    const issues = (sprache: string) =>
      collectStartupIssues({ env: { NODE_ENV: 'production' }, authProviders: [] }, sprache);
    expect(issues('de').some((i) => i.includes('CORS_ORIGIN fehlt'))).toBe(true);
    expect(issues('en').some((i) => i.includes('CORS_ORIGIN is missing'))).toBe(true);
  });

  it('meldet einen zu kurzen Master-Key', () => {
    const warnings = collectStartupWarnings({
      JWT_SECRET: 'x'.repeat(40),
      COOKIE_SECRET: 'y'.repeat(40),
      SECRETS_KEY: 'kurz',
      AUTH_PROVIDER: 'oidc', // otherwise the dev login reports in (ADR 0163) — here it is about the key
    });
    expect(warnings).toEqual([expect.stringContaining('SECRETS_KEY')]);
  });

  it('schweigt bei ordentlicher Konfiguration', () => {
    expect(
      collectStartupWarnings({
        JWT_SECRET: 'x'.repeat(40),
        COOKIE_SECRET: 'y'.repeat(40),
        SECRETS_KEY: 'z'.repeat(40),
        AUTH_PROVIDER: 'oidc', // proper = no dev login (ADR 0163)
      })
    ).toEqual([]);
  });
});

describe('collectStartupIssues — Master-Key (S-17)', () => {
  const base = {
    NODE_ENV: 'production',
    JWT_SECRET: 'x'.repeat(40),
    COOKIE_SECRET: 'y'.repeat(40),
    CORS_ORIGIN: 'https://a.example',
  };
  const providers = [{ type: 'oidc', configured: true }];

  it('verweigert den Start bei zu kurzem SECRETS_KEY', () => {
    const issues = collectStartupIssues({
      env: { ...base, SECRETS_KEY: 'kurz' },
      authProviders: providers,
    });
    expect(issues).toEqual([expect.stringContaining('SECRETS_KEY')]);
  });

  it('greift auch bei einem vertippten NODE_ENV', () => {
    // Before: `NODE_ENV=prod` → no check at all.
    const issues = collectStartupIssues({
      env: { ...base, NODE_ENV: 'prod', JWT_SECRET: 'dev-secret-change-in-production' },
      authProviders: providers,
    });
    expect(issues.some((i) => i.includes('JWT_SECRET'))).toBe(true);
  });
});

// ADR 0311: the template `.env.morfira.example` carries `change-me`. Whoever copies it instead of
// letting `bootstrap.sh` run had a key that everyone knows — and the guard knew only
// the three dev defaults from the source. An arbitrarily short key passed just as well.
describe('Platzhalter und zu kurze Sitzungs-Schlüssel (ADR 0311)', () => {
  const base = {
    NODE_ENV: 'production',
    JWT_SECRET: 'x'.repeat(40),
    COOKIE_SECRET: 'y'.repeat(40),
    CORS_ORIGIN: 'https://a.example',
  };
  const providers = [{ type: 'konten', configured: true }];

  it('verweigert in Produktion einen Platzhalter als JWT_SECRET', () => {
    const issues = collectStartupIssues({
      env: { ...base, JWT_SECRET: 'change-me' },
      authProviders: providers,
    });
    expect(issues).toEqual([expect.stringMatching(/^JWT_SECRET ist ein Platzhalter/)]);
  });

  it('verweigert in Produktion einen zu kurzen Schlüssel', () => {
    const issues = collectStartupIssues({
      env: { ...base, COOKIE_SECRET: 'q7Rk2mWx9Lp4' },
      authProviders: providers,
    });
    expect(issues).toEqual([expect.stringMatching(/^COOKIE_SECRET ist zu kurz/)]);
  });

  it('nimmt einen langen Platzhalter als Master-Key nicht an', () => {
    const issues = collectStartupIssues({
      env: { ...base, SECRETS_KEY: 'change-me-change-me-change-me' },
      authProviders: providers,
    });
    expect(issues).toEqual([expect.stringMatching(/^SECRETS_KEY ist ein Platzhalter/)]);
  });

  it('lässt die Werte durch, die bootstrap.sh erzeugt (openssl rand -hex 32)', () => {
    const hex = 'a3f1'.repeat(16);
    expect(hex).toHaveLength(64);
    expect(
      collectStartupIssues({
        env: { ...base, JWT_SECRET: hex, COOKIE_SECRET: hex, SECRETS_KEY: hex },
        authProviders: providers,
      })
    ).toEqual([]);
  });

  it('warnt außerhalb der Produktion, statt den Start zu verweigern', () => {
    const warnings = collectStartupWarnings({
      JWT_SECRET: 'change-me',
      COOKIE_SECRET: 'kurz',
      AUTH_PROVIDER: 'konten',
    });
    expect(warnings).toEqual([
      expect.stringMatching(/^JWT_SECRET ist ein Platzhalter/),
      expect.stringMatching(/^COOKIE_SECRET ist zu kurz/),
    ]);
  });

  it('erkennt jeden Platzhalter der mitgelieferten Vorlage', () => {
    // Guard against drift: if the template gets a different placeholder, the guard must know it.
    const vorlage = readFileSync(
      fileURLToPath(new URL('../../../../../.env.morfira.example', import.meta.url)),
      'utf-8'
    );
    const werte = [...vorlage.matchAll(/^(?:JWT_SECRET|COOKIE_SECRET|SECRETS_KEY)=(\S+)/gm)].map(
      (m) => m[1] ?? ''
    );
    expect(werte).toHaveLength(3);
    for (const wert of werte) expect(isPlaceholderSecret(wert)).toBe(true);
  });

  it('hält die Mindestlänge bei 256 Bit', () => {
    expect(MIN_SESSION_SECRET_LENGTH).toBe(32);
  });
});
