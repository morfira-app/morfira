// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';

import '../lib/i18n.js';
import i18n from 'i18next';
import {
  formatImportPreview,
  formatImportResult,
  type ImportDeactivation,
  type ImportPreview,
} from '../features/admin/import-preview.js';

/**
 * ADR 0496 (follow-up App-Optik C5): a page with an unknown menu icon arrives without an icon, and the
 * import says so — under a heading of its own, not as “deaktiviert, bitte einschalten” (disabled, please switch on).
 */
beforeAll(async () => {
  await i18n.changeLanguage('de');
});

const t = i18n.t.bind(i18n);
const icon: ImportDeactivation = {
  kind: 'page_icon',
  name: 'kunden',
  reasons: ['unknown_icon'],
  icon: 'boxicons:bx-kunde',
};
const js: ImportDeactivation = { kind: 'js_function', name: 'rechne', reasons: ['js_code'] };

describe('Import meldet entfernte Menü-Icons', () => {
  it('Ergebnis: eigene Überschrift, nicht unter „deaktiviert angelegt“', () => {
    const text = formatImportResult([js, icon], t);
    expect(text).toContain('1 Objekt wurde deaktiviert angelegt');
    expect(text).toContain('1 Seite kam ohne Menü-Icon an');
    expect(text).toContain('• kunden: „boxicons:bx-kunde“');
    // The icon row is not in the list for switching on.
    const abschnitt = text.slice(0, text.indexOf('ohne Menü-Icon'));
    expect(abschnitt).not.toContain('kunden');
  });

  it('nur ein Icon: kein „deaktiviert“-Hinweis', () => {
    const text = formatImportResult([icon], t);
    expect(text).not.toContain('deaktiviert');
    expect(text).toContain('ohne Menü-Icon');
  });

  it('Vorschau nennt es vor dem Import', () => {
    const vorschau = {
      application: { slug: 'x', name: 'X' },
      pages: [{ slug: 'kunden', title: 'Kunden' }],
      actionCount: 0,
      externalSteps: [],
      connectors: [],
      jsFunctions: [],
      deactivations: [icon],
    } as unknown as ImportPreview;
    const text = formatImportPreview(vorschau, t);
    expect(text).toContain('Kommt ohne Menü-Icon an');
    expect(text).not.toContain('Wird deaktiviert angelegt');
  });
});
