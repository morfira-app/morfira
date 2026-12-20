import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { pruefFallSchema } from '@morfira/zod-schemas';

const FALL_DIR = resolve(import.meta.dirname, '../../../../pruefstand/faelle');

/**
 * ADR 0129 — the case collection is part of the repo and is checked like code.
 *
 * A test case that only stands out on a run against the instance costs an LLM call just to
 * learn that a field was misspelled. This check costs milliseconds.
 */
describe('Die Prüffälle sind wohlgeformt', () => {
  const dateien = existsSync(FALL_DIR)
    ? readdirSync(FALL_DIR).filter((f) => f.endsWith('.json'))
    : [];

  it('es gibt mindestens einen Fall', () => {
    expect(dateien.length).toBeGreaterThan(0);
  });

  it.each(dateien)('%s entspricht dem Schema', (datei) => {
    const roh = JSON.parse(readFileSync(join(FALL_DIR, datei), 'utf8'));
    const geprueft = pruefFallSchema.safeParse(roh);
    if (!geprueft.success) {
      throw new Error(`${datei}: ${JSON.stringify(geprueft.error.issues, null, 2)}`);
    }
    expect(geprueft.data.id).toBe(datei.replace(/\.json$/, ''));
  });

  it.each(dateien)('%s verweist auf ein vorhandenes Ausgangs-Bündel', (datei) => {
    const fall = pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, datei), 'utf8')));
    const pfad = resolve(dirname(join(FALL_DIR, datei)), fall.ausgangslage.buendel);
    expect(existsSync(pfad), `${fall.ausgangslage.buendel} fehlt`).toBe(true);
    const buendel = JSON.parse(readFileSync(pfad, 'utf8'));
    expect(Array.isArray(buendel.pages)).toBe(true);
  });

  it.each(dateien)('%s nennt in keiner Erwartung eine Kennung', (datei) => {
    // The lesson from spike V3: a restore creates pages, elements and connectors ANEW —
    // all IDs change. A case that checks against a number is worthless after the first reset.
    // Expectations name ref names, slugs and connector names.
    const text = JSON.stringify(
      pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, datei), 'utf8'))).erwartung
    );
    expect(text).not.toMatch(/"(elementId|pageId|httpConnectorId|appId|connectorId)"\s*:/);
  });

  it.each(dateien)('%s begründet jeden bekannten Mangel', (datei) => {
    const fall = pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, datei), 'utf8')));
    for (const e of fall.erwartung) {
      if (e.bekannterMangel !== undefined) {
        // A marker without a reason becomes a silent exception that nobody questions anymore.
        expect(e.bekannterMangel, `${datei}: ${e.art}`).toMatch(/^[A-Z]\d+\s+—\s+\S/);
      }
    }
  });

  it('das Ausgangs-Bündel trägt keine Geheimniswerte', () => {
    // An export contains only `${secret:db:<key>}` references. If a value ever made it into the repo, it would stay
    // there permanently — even after deletion, in the history.
    for (const datei of dateien) {
      const fall = pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, datei), 'utf8')));
      const roh = readFileSync(
        resolve(dirname(join(FALL_DIR, datei)), fall.ausgangslage.buendel),
        'utf8'
      );
      expect(roh).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/); // JWT-artige Zeichenketten
      // App variables carry settings (company name, IBAN) and are not secrets — those are kept
      // separately and never travel along. A variable named after a secret must not carry
      // a value, though; the rest of the bundle is checked for long values as before (ADR 0322).
      const { variables = [], ...rest } = JSON.parse(roh) as {
        variables?: Array<{ key: string; value?: unknown }>;
      };
      for (const v of variables) {
        if (/token|secret|passw|api_?key/i.test(v.key)) expect(v.value ?? '', v.key).toBe('');
      }
      expect(JSON.stringify(rest)).not.toMatch(
        /"(value|token|apiKey|password)"\s*:\s*"[^"$][^"]{16,}"/
      );
    }
  });
});

/**
 * ADR 0129 — credentials of the test bench. An API token on the command line ends up in the
 * shell history, in the process list and in every logging transcript; on 2026-09-03 exactly
 * that happened. The template stays versioned, the filled-in file never.
 */
describe('Die Prüfstand-Zugangsdaten bleiben außerhalb des Repos', () => {
  const wurzel = resolve(FALL_DIR, '../..');

  it('die Vorlage ist da und trägt keine Werte', () => {
    const pfad = join(wurzel, 'pruefstand/.env.beispiel');
    expect(existsSync(pfad)).toBe(true);
    for (const zeile of readFileSync(pfad, 'utf8').split('\n')) {
      const t = zeile.trim();
      if (!t || t.startsWith('#')) continue;
      const [name, ...rest] = t.split('=');
      const wert = rest.join('=');
      // An example value for a key would be an invitation to leave it in place.
      if (name?.startsWith('PRUEFSTAND_SECRET_') || name === 'PRUEFSTAND_PASS') {
        expect(wert, `${name} darf in der Vorlage keinen Wert tragen`).toBe('');
      }
    }
  });

  it('die gefüllte Datei ist ausgeschlossen', () => {
    const ignore = readFileSync(join(wurzel, '.gitignore'), 'utf8');
    expect(ignore).toMatch(/^pruefstand\/\.env$/m);
    expect(ignore).not.toMatch(/^pruefstand\/\.env\.beispiel$/m);
  });

  it('kein Fall nennt einen Geheimniswert', () => {
    const faelle = existsSync(FALL_DIR)
      ? readdirSync(FALL_DIR).filter((f) => f.endsWith('.json'))
      : [];
    expect(faelle.length).toBeGreaterThan(0);
    for (const datei of faelle) {
      const roh = readFileSync(join(FALL_DIR, datei), 'utf8');
      expect(roh, datei).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    }
  });
});
