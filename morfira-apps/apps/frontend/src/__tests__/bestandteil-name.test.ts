// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TFunction } from 'i18next';
import { BESTANDTEILE } from '@morfira/zod-schemas';

import { BESTANDTEIL_NAME_KEY, appAnzeigeName } from '../features/shared/app-name.js';
import { EINSTIEG_DARSTELLUNG } from '../features/shell/fester-einstieg.js';
import de from '../locales/de.json';
import en from '../locales/en.json';

/**
 * ADR 0454 — **a built-in part is called in the UI what the product calls it.** Its name is
 * product text and follows the language; the name from the database is operator input and applies only to
 * the customer's apps. Before, the English UI showed the entry “Knowledge” next to the
 * header “Wissen”, and “KI-Verwaltung” stayed German in every list.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..');
const BUENDEL = resolve(HERE, '../../../../bundles');

const lies = (pfad: string, json: Record<string, unknown>): unknown =>
  pfad.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], json);

describe('Name eines Bestandteils (ADR 0454)', () => {
  it('jeder Bestandteil hat einen Namen in jeder Sprache', () => {
    for (const b of BESTANDTEILE) {
      const key = BESTANDTEIL_NAME_KEY[b.schluessel];
      expect(typeof lies(key, de), `${key} (de)`).toBe('string');
      expect(typeof lies(key, en), `${key} (en)`).toBe('string');
    }
  });

  it('der deutsche Produktname ist der App-Name im Bündel — Server, Export und Audit nennen ihn so', () => {
    for (const b of BESTANDTEILE) {
      const buendel = JSON.parse(readFileSync(resolve(BUENDEL, b.buendel), 'utf8')) as {
        application: { name: string };
      };
      expect(lies(BESTANDTEIL_NAME_KEY[b.schluessel], de), b.schluessel).toBe(
        buendel.application.name
      );
    }
  });

  it('der feste Einstieg liest denselben Schlüssel — eine Quelle für Einstieg und Kopfzeile', () => {
    expect(EINSTIEG_DARSTELLUNG.wissen.titelKey).toBe(BESTANDTEIL_NAME_KEY.wissen);
  });

  it('Bestandteil → Produktname; App des Kunden → ihr Name aus der Datenbank', () => {
    const t = ((k: string) => `übersetzt:${k}`) as unknown as TFunction;
    expect(appAnzeigeName({ name: 'Wissen', systemKey: 'wissen' }, t)).toBe(
      'übersetzt:bestandteil.name.wissen'
    );
    expect(appAnzeigeName({ name: 'KI-Verwaltung', systemKey: 'core-verwaltung' }, t)).toBe(
      'übersetzt:bestandteil.name.coreVerwaltung'
    );
    expect(appAnzeigeName({ name: 'Elektro Schmidt' }, t)).toBe('Elektro Schmidt');
    // A flag this code does not know (a newer version wrote it): the name stays.
    expect(appAnzeigeName({ name: 'Neu', systemKey: 'unbekannt' }, t)).toBe('Neu');
  });

  // The places where a built-in part appears by name: header (app and Administration),
  // frame of the Administration, return path and section of the sidebar, head of the app menu, “Apps verwalten” (manage apps).
  // The switchers show only the customer's apps (`kundenApps`, ADR 0453) and may take the name raw.
  const STELLEN: Array<[string, RegExp]> = [
    ['features/shell/AppShell.tsx', /currentApp\??\.name\b/],
    ['features/shell/AppNav.tsx', /\{app\.name\}/],
    ['features/verwaltung/VerwaltungRahmen.tsx', /\)\?\.name\b/],
    ['features/verwaltung/VerwaltungNav.tsx', /rueckApp\??\.name\b/],
    ['features/admin/AdminAppsList.tsx', /\{app\.name\}|accessor: \(app\) => app\.name/],
  ];
  it.each(STELLEN)('%s nennt den Namen über appAnzeigeName', (datei, roh) => {
    const quelle = readFileSync(resolve(SRC, datei), 'utf8');
    expect(quelle).toContain('appAnzeigeName(');
    expect(quelle, 'roher App-Name an einer Stelle, die Bestandteile zeigt').not.toMatch(roh);
  });
});

/**
 * Phase 5, finding 11: in “Verbindungen › Geheimnisse” (connections › secrets) and “Daten › Variablen” (data › variables) the button
 * “Verwendungen” (usages) sat over the neighboring column — the action column was a fixed 56 px wide, measured for “✕”.
 * An action column with the button “Verwendungen” computes its width from the buttons.
 */
describe('Aktionsspalten mit „Verwendungen“ (Phase 5)', () => {
  it.each(['features/admin/AdminSecrets.tsx', 'features/admin/AdminVariables.tsx'])(
    '%s nimmt die Breite aus den Knöpfen',
    (datei) => {
      const quelle = readFileSync(resolve(SRC, datei), 'utf8');
      const spalte = quelle.slice(quelle.indexOf("id: 'actions'"));
      const bisZelle = spalte.slice(0, spalte.indexOf('cell:'));
      expect(bisZelle).toMatch(/width: actionsColumnWidth\(/);
      expect(bisZelle).not.toMatch(/width: \d+/);
    }
  );
});

describe('wo Personen App-Namen sehen, steht der Anzeigename (ADR 0454, Mehrsprachigkeit AP5)', () => {
  // Start screen, app switcher, header hints, help center, admin lists — each can show a built-in
  // part (Knowledge). They rendered `app.name`, so an English start screen said "Wissen".
  const DATEIEN = [
    'features/shell/AppSwitcherModes.tsx',
    'features/shell/StartScreen.tsx',
    'router.tsx',
    'features/help/HelpCenterPage.tsx',
    'features/admin/AdminPages.tsx',
    'features/admin/AdminInstanceSettings.tsx',
  ];

  it.each(DATEIEN)('%s zeigt keinen rohen App-Namen', (datei) => {
    const text = readFileSync(resolve(SRC, datei), 'utf8');
    expect(text).toContain('appAnzeigeName(');
    const roh = text
      .split('\n')
      .filter((z) =>
        /\{app\??\.name\}|title=\{app\.name\}|app\??\.name \?\?|app\.name\.charAt|name=\{app\.name\}/.test(
          z
        )
      );
    expect(roh).toEqual([]);
  });
});
