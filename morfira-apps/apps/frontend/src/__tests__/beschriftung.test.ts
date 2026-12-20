// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { workflowStepSchema } from '@morfira/zod-schemas';
import i18n from '../lib/i18n.js';
import de from '../locales/de.json';
import en from '../locales/en.json';
import {
  schrittName,
  tabellenName,
  zustandName,
} from '../features/elements/workflow/beschriftung.js';

/**
 * A step without a name of its own was called by its raw type in the status matrix and log
 * (`set_subject`, demo finding Elektro app). Now `schrittName` names it after its type in the
 * language of the UI — which only holds if every type has a name in both languages.
 */

const typen = workflowStepSchema.options.map((o) => o.shape.type.value as string);

describe('schrittName', () => {
  it('der eigene Name hat Vorrang', () => {
    expect(schrittName({ name: 'Angebot prüfen', type: 'user_interaction' }, i18n.t)).toBe(
      'Angebot prüfen'
    );
  });

  it('ohne Namen: der Name des Typs, nicht der Rohwert', async () => {
    await i18n.changeLanguage('de');
    expect(schrittName({ name: null, type: 'set_subject' }, i18n.t)).toBe('Datensatz zuordnen');
    await i18n.changeLanguage('en');
    expect(schrittName({ type: 'set_subject' }, i18n.t)).not.toBe('set_subject');
  });

  it('unbekannter Typ fällt auf den Rohwert zurück statt auf den Schlüssel', () => {
    expect(schrittName({ name: null, type: 'gibt_es_nicht' }, i18n.t)).toBe('gibt_es_nicht');
  });

  it('jeder Schritttyp hat einen Namen in beiden Sprachen', () => {
    expect(typen.length).toBeGreaterThan(40);
    const fehlt = (stepType: Record<string, string>) => typen.filter((t) => !stepType[t]);
    expect(fehlt(de.workflows.stepType as Record<string, string>)).toEqual([]);
    expect(fehlt(en.workflows.stepType as Record<string, string>)).toEqual([]);
  });
});

describe('zustandName und tabellenName', () => {
  it('Zustände in der Sprache der Oberfläche, Unbekanntes roh', async () => {
    await i18n.changeLanguage('de');
    expect(zustandName('success', i18n.t)).toBe('Erledigt');
    expect(zustandName('waiting', i18n.t)).toBe('Wartet');
    expect(zustandName('gibt_es_nicht', i18n.t)).toBe('gibt_es_nicht');
  });

  it('Tabelle: Titel ihrer Seite, sonst der technische Name', () => {
    expect(tabellenName({ collection: 'auftraege', collectionLabel: 'Aufträge' })).toBe('Aufträge');
    expect(tabellenName({ collection: 'kunden', collectionLabel: null })).toBe('kunden');
    expect(tabellenName({ collection: 'kunden' })).toBe('kunden');
  });
});
