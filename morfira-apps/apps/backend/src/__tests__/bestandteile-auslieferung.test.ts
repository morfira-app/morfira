import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BESTANDTEILE } from '@morfira/zod-schemas';
import { describe, expect, it } from 'vitest';

import { loadConfig } from '../config.js';
import { isEnvSecretAllowed } from '../services/secrets/providers/env.js';
import { bewerteBestandteile } from '../services/betriebs-check/bestandteile.js';
import { buendelMitInternemHost, coreSchluesselAusUmgebung } from '../services/werk-abgleich.js';

/**
 * Guard for the built-in parts' delivery path (ADR 0451) — modeled on
 * `help-seed-deployment.test.ts`: the chain is checked against the source text, because a real run
 * needs Docker. What breaks it breaks silently: if a `COPY` line is missing, the reconciliation finds
 * nothing in the container; if the switch is missing in Compose, a console never comes; if a key is missing,
 * the console does not reach Core. The reconciliation itself is checked by `werk-abgleich-pg.test.ts`.
 */

const APPS = resolve(import.meta.dirname, '..', '..', '..', '..');
const lies = (rel: string): string => readFileSync(resolve(APPS, rel), 'utf8');

describe('Bündel im Abbild', () => {
  const dockerfile = lies('apps/backend/Dockerfile');
  // Find the stage by its name, not by the base tag — that one is deliberately raised.
  const start = dockerfile.search(/^FROM \S+ AS runtime$/m);
  const laufzeit = start === -1 ? '' : dockerfile.slice(start);

  it.each(BESTANDTEILE.map((b) => [b.schluessel, b] as const))(
    '%s: das Bündel liegt im Repo und wird in die Laufzeit-Stufe kopiert',
    (_k, b) => {
      expect(statSync(resolve(APPS, 'bundles', b.buendel)).isFile()).toBe(true);
      const ordner = b.buendel.slice(0, b.buendel.lastIndexOf('/') + 1);
      expect(laufzeit).toContain(`COPY bundles/${b.buendel} /app/bundles/${ordner}`);
    }
  );

  it('die Laufzeit-Stufe nennt dem Backend das Verzeichnis', () => {
    expect(laufzeit).toMatch(/^ENV BESTANDTEILE_DIR=\/app\/bundles$/m);
    // Before switching to `node`: the file belongs to root, the service only reads it.
    expect(laufzeit.indexOf('ENV BESTANDTEILE_DIR')).toBeLessThan(laufzeit.indexOf('USER node'));
  });

  it('der Build-Kontext schließt die Bündel nicht aus', () => {
    const ignore = lies('.dockerignore')
      .split('\n')
      .map((z) => z.trim());
    expect(ignore.some((z) => z === 'bundles' || z.startsWith('bundles/'))).toBe(false);
  });

  it('die Bündel werden gelesen, nie importiert (check:imports, Abbild ohne bundles/ im Build)', () => {
    const treffer: string[] = [];
    const gehe = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const pfad = join(dir, name);
        if (statSync(pfad).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules') gehe(pfad);
        } else if (
          /\.tsx?$/.test(name) &&
          /from\s+['"][^'"]*bundles\//.test(readFileSync(pfad, 'utf8'))
        ) {
          treffer.push(pfad);
        }
      }
    };
    gehe(resolve(APPS, 'apps/backend/src'));
    expect(treffer).toEqual([]);
  });

  it('jedes Bündel nennt genau die Geheimnisse, die der Abgleich schreibt', () => {
    for (const b of BESTANDTEILE) {
      const roh = lies(`bundles/${b.buendel}`);
      const genannt = [
        ...new Set([...roh.matchAll(/\$\{secret:db:([A-Z0-9_]+)\}/g)].map((m) => m[1])),
      ];
      expect(genannt.sort(), b.buendel).toEqual([...b.geheimnisse].sort());
    }
  });
});

describe('Compose und Schalter', () => {
  const compose = lies('../docker-compose.morfira.yml');
  const backend = compose.slice(
    compose.indexOf('  apps-backend:'),
    compose.indexOf('  apps-frontend:')
  );

  it('Compose schaltet den Abgleich ein und reicht Adresse und Schlüssel durch', () => {
    expect(backend).toContain("BESTANDTEILE_ABGLEICH: 'true'");
    expect(backend).toContain('CORE_INTERNAL_URL: ${CORE_INTERNAL_URL:-http://core-backend:8000}');
    for (const k of [
      'CORE_ADMIN_KEY',
      'CORE_API_KEY',
      'APPS_AI_BACKEND_KEY',
      'APPS_AI_BACKEND_BASE_URL',
    ]) {
      expect(backend).toContain(`${k}: \${${k}:-}`);
    }
  });

  it('ohne ausdrückliches Einschalten bleibt er aus — Entwicklung und Tests (NODE_ENV taugt nicht)', () => {
    expect(loadConfig({}).bestandteileAbgleich).toBe(false);
    expect(loadConfig({ NODE_ENV: 'production' }).bestandteileAbgleich).toBe(false);
    expect(loadConfig({ BESTANDTEILE_ABGLEICH: 'ja' }).bestandteileAbgleich).toBe(false);
    expect(loadConfig({ BESTANDTEILE_ABGLEICH: 'true' }).bestandteileAbgleich).toBe(true);
    expect(loadConfig({}).coreInternalUrl).toBe('http://core-backend:8000');
  });

  it('der Server gleicht nach den Schemata ab und schreibt die Schlüssel vor listen', () => {
    const index = lies('apps/backend/src/index.ts');
    const tabellen = index.indexOf('.then(() => ensureAllCollectionTables())');
    const abgleich = index.indexOf('.then(() => starteWerkAbgleich())');
    expect(tabellen).toBeGreaterThan(-1);
    expect(abgleich).toBeGreaterThan(tabellen);
    // In the background: no `await` before the chain.
    expect(index).toMatch(/void ensureAllAppSchemas\(\)/);
    const geheimnisse = index.indexOf('await schreibeBestandteilGeheimnisseVorStart()');
    expect(geheimnisse).toBeGreaterThan(-1);
    expect(geheimnisse).toBeLessThan(index.indexOf('app.listen('));
  });
});

describe('Schlüssel', () => {
  it('kein Konfigurations-Verweis liest die Core-Schlüssel — auch nicht über SECRET_ENV_ALLOW', () => {
    const env = { SECRET_ENV_ALLOW: 'CORE_ADMIN_KEY,CORE_API_KEY,APPS_AI_BACKEND_KEY' };
    for (const k of ['CORE_ADMIN_KEY', 'CORE_API_KEY', 'APPS_AI_BACKEND_KEY']) {
      expect(isEnvSecretAllowed(k, env), k).toBe(false);
    }
  });

  it('als CORE_API_KEY gilt der act_as-Schlüssel, außer ein fremder Anbieter ist gesetzt', () => {
    expect(
      coreSchluesselAusUmgebung({ coreAdminKey: 'a', coreApiKey: 'boot', appsKey: 'actas' })
    ).toEqual({
      CORE_ADMIN_KEY: 'a',
      CORE_API_KEY: 'actas',
    });
    expect(
      coreSchluesselAusUmgebung({
        coreApiKey: 'boot',
        appsKey: 'sk-openai',
        fremdeBasis: 'https://api.openai.com/v1',
      })
    ).toEqual({ CORE_API_KEY: 'boot' });
    expect(coreSchluesselAusUmgebung({ coreApiKey: 'boot' })).toEqual({ CORE_API_KEY: 'boot' });
    expect(coreSchluesselAusUmgebung({})).toEqual({});
  });
});

describe('Host-Rewrite', () => {
  it('Adressen und die nackte Freigabe, sonst nichts', () => {
    const aus = buendelMitInternemHost(
      {
        baseUrl: 'http://localhost:8000',
        allowPrivateHosts: ['localhost'],
        pfad: 'http://localhost:8000/api/v1/notes?x=1',
        text: 'localhost ist hier nur ein Wort',
        zahl: 8000,
      },
      'http://core:9000/'
    );
    expect(aus).toEqual({
      baseUrl: 'http://core:9000',
      allowPrivateHosts: ['core'],
      pfad: 'http://core:9000/api/v1/notes?x=1',
      text: 'localhost ist hier nur ein Wort',
      zahl: 8000,
    });
  });
});

describe('Betriebs-Check: nie ok ohne Aussage', () => {
  const start = new Date('2026-11-14T12:00:00Z');
  const zeile = (key: string, extra: Record<string, unknown> = {}) => ({
    system_key: key,
    fassung: 3,
    software: 'v1',
    letzter_fehler: null,
    geheimnisse: null,
    geprueft_am: '2026-11-14T12:01:00Z',
    app_id: 7,
    ...extra,
  });

  it('beide abgeglichen ⇒ ok', () => {
    expect(bewerteBestandteile([zeile('core-verwaltung'), zeile('wissen')], start).status).toBe(
      'ok'
    );
  });

  it('eine Zeile fehlt oder stammt von vor dem Start ⇒ unbekannt', () => {
    expect(bewerteBestandteile([zeile('core-verwaltung')], start)).toMatchObject({
      status: 'unbekannt',
      grund: 'laeuft',
    });
    const alt = zeile('wissen', { geprueft_am: '2026-11-14T11:00:00Z' });
    expect(bewerteBestandteile([zeile('core-verwaltung'), alt], start).status).toBe('unbekannt');
  });

  it('Fehler ⇒ todo, Muss-Punkt, wenn die App ganz fehlt', () => {
    const b = bewerteBestandteile(
      [zeile('core-verwaltung', { letzter_fehler: 'kaputt', app_id: null }), zeile('wissen')],
      start
    );
    expect(b).toMatchObject({ status: 'todo', grund: 'fehler', schwere: 'muss' });
    expect(b.detail).toContain('core-verwaltung: kaputt');
  });

  it('fehlender Schlüssel ⇒ warn', () => {
    const b = bewerteBestandteile(
      [zeile('core-verwaltung', { geheimnisse: 'CORE_ADMIN_KEY' }), zeile('wissen')],
      start
    );
    expect(b).toMatchObject({ status: 'warn', grund: 'geheimnisse' });
  });
});
