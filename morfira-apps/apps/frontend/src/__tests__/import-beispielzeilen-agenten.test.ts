// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';

import '../lib/i18n.js';
import i18n from 'i18next';
import { formatImportResult, type ImportDeactivation } from '../features/admin/import-preview.js';

/**
 * ADR 0635: two things the import now reports.
 * - The agent opt-in (MCP) arrives switched off — it belongs in the list of things to switch on.
 * - A sample row of a template that breaks a rule of its table is left out — under a heading of its
 *   own: the app is complete, there is nothing to switch on.
 */
beforeAll(async () => {
  await i18n.changeLanguage('de');
});

const t = i18n.t.bind(i18n);
const agenten: ImportDeactivation = {
  kind: 'agent_tools',
  name: 'AGENT_TOOLS_ENABLED',
  reasons: ['agent_opt_in'],
};
const zeile: ImportDeactivation = {
  kind: 'sample_row',
  name: 'kuehlmessungen #57',
  reasons: ['breaks_rule'],
  detail: 'Die Temperatur liegt über dem Grenzwert – bitte eine Maßnahme eintragen.',
};

describe('Import meldet Agenten-Freigabe und ausgelassene Beispielzeilen', () => {
  it('die Agenten-Freigabe steht unter „deaktiviert angelegt“ mit dem Grund', () => {
    const text = formatImportResult([agenten], t);
    expect(text).toContain('1 Objekt wurde deaktiviert angelegt');
    expect(text).toContain('Freigabe für Agenten (MCP) „AGENT_TOOLS_ENABLED"');
    expect(text).toContain('entscheidet der Betreiber dieser Installation');
  });

  it('eine ausgelassene Beispielzeile hat eine eigene Überschrift und nennt die Regel', () => {
    const text = formatImportResult([agenten, zeile], t);
    expect(text).toContain('1 Objekt wurde deaktiviert angelegt');
    expect(text).toContain('1 Beispielzeile der Vorlage bricht eine Regel ihrer Tabelle');
    expect(text).toContain('• kuehlmessungen #57: Die Temperatur liegt über dem Grenzwert');
    const einschalten = text.slice(0, text.indexOf('Beispielzeile der Vorlage'));
    expect(einschalten).not.toContain('kuehlmessungen');
  });

  it('nur ausgelassene Zeilen: kein „deaktiviert“-Hinweis', () => {
    const text = formatImportResult([zeile], t);
    expect(text).not.toContain('deaktiviert');
  });

  it('englisch gibt es beide Texte', async () => {
    await i18n.changeLanguage('en');
    try {
      const text = formatImportResult([agenten, zeile], t);
      expect(text).toContain('Agent access (MCP)');
      expect(text).toContain('1 sample row of the template breaks a rule of its table');
    } finally {
      await i18n.changeLanguage('de');
    }
  });
});
