import { describe, expect, it } from 'vitest';
import {
  applyTemplateOverlay,
  hasTemplateDataTranslations,
  localizeTemplateData,
  readPointer,
  templateTexts,
} from '../vorlagen-texte.js';

/** A small template: one page, a data model with every kind of field, sample rows. */
const vorlage = () => ({
  morfiraExport: 1,
  application: { slug: 'kontakte', name: 'Kontakte' },
  recordSchemas: [
    {
      collection: 'kontakte',
      keyField: 'nummer',
      description: 'Eine Zeile je Kontakt.',
      fields: [
        { name: 'nummer', label: 'Nummer', type: 'text' },
        { name: 'firma', label: 'Firma', type: 'text', unit: 'EUR' },
        { name: 'notiz', label: 'Notiz', type: 'text', description: 'Freier Vermerk.' },
        { name: 'kuerzel', label: 'Kürzel', type: 'text', unique: true },
        { name: 'status', label: 'Status', type: 'text' },
        { name: 'typ', label: 'Typ', type: 'select', options: ['Kunde', 'Lieferant'] },
        { name: 'email', label: 'E-Mail', type: 'text' },
        { name: 'menge', label: 'Menge', type: 'number', unit: 'Stück' },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'kontakte',
      keyField: 'nummer',
      rows: [
        {
          nummer: 'Kunde Nord',
          firma: 'Meier Maschinenbau GmbH',
          notiz: 'Ruft lieber vormittags an',
          kuerzel: 'Meier',
          status: 'In Klärung',
          typ: 'Kunde',
          email: 'vogt@meier.example',
          menge: 3,
        },
        { nummer: 'K-2', firma: 'ABC-GMBH', notiz: { $date: 'today-1' }, status: 'Erledigt' },
      ],
    },
  ],
  pages: [
    {
      slug: 'liste',
      meta: { title: 'Kontakte' },
      elements: [
        {
          element_type: 'table',
          config: { columns: [{ field: 'firma', title: 'Firma' }], emptyText: 'Noch nichts da' },
          data_source: { type: 'sql', sql: "SELECT * FROM kontakte WHERE status <> 'Erledigt'" },
        },
      ],
      uiRules: [{ rule: { when: { field: 'status', op: '==', value: 'In Klärung' } } }],
    },
  ],
});

const pointers = (kind: string) =>
  templateTexts(vorlage())
    .filter((t) => t.kind === kind)
    .map((t) => t.pointer);

describe('templateTexts', () => {
  it('finds the page texts like visibleTexts', () => {
    expect(pointers('page')).toEqual([
      '/pages/0/meta/title',
      '/pages/0/elements/0/config/columns/0/title',
      '/pages/0/elements/0/config/emptyText',
    ]);
  });

  it('finds labels, descriptions and units of the data model — no code-like unit', () => {
    const model = pointers('model');
    expect(model).toContain('/recordSchemas/0/description');
    expect(model).toContain('/recordSchemas/0/fields/5/label');
    expect(model).toContain('/recordSchemas/0/fields/2/description');
    expect(model).toContain('/recordSchemas/0/fields/7/unit');
    expect(model).not.toContain('/recordSchemas/0/fields/1/unit');
  });

  it('takes sample values of free-text fields only, and only prose', () => {
    // nummer: key · kuerzel: unique · typ: select · email: address · menge: number ·
    // `ABC-GMBH`: no lowercase letter · status: matched by SQL and a UI rule · notiz in row 2: a date
    expect(pointers('sample')).toEqual([
      '/sampleRecords/0/rows/0/firma',
      '/sampleRecords/0/rows/0/notiz',
    ]);
  });
});

describe('applyTemplateOverlay', () => {
  it('turns the German at each pointer into an $i18n node and leaves the input as it was', () => {
    const quelle = vorlage();
    const { bundle, refused } = applyTemplateOverlay(quelle, {
      '/pages/0/meta/title': { de: 'Kontakte', en: 'Contacts' },
      '/recordSchemas/0/fields/2/label': { de: 'Notiz', en: 'Note' },
      '/sampleRecords/0/rows/0/notiz': {
        de: 'Ruft lieber vormittags an',
        en: 'Prefers calls in the morning',
      },
    });
    expect(refused).toEqual([]);
    expect(readPointer(bundle, '/pages/0/meta/title')).toEqual({
      $i18n: { de: 'Kontakte', en: 'Contacts' },
    });
    expect(readPointer(bundle, '/recordSchemas/0/fields/2/label')).toEqual({
      $i18n: { de: 'Notiz', en: 'Note' },
    });
    expect(readPointer(quelle, '/pages/0/meta/title')).toBe('Kontakte');
  });

  it('refuses a stale, a bilingual, a non-text, an untranslated and a token-losing entry', () => {
    const quelle = vorlage();
    quelle.pages[0]!.meta.title = { $i18n: { de: 'Kontakte', en: 'Contacts' } } as never;
    quelle.pages[0]!.elements[0]!.config.emptyText = 'Noch nichts da: ${params.q}';
    const { bundle, refused } = applyTemplateOverlay(quelle, {
      '/recordSchemas/0/fields/2/label': { de: 'Vermerk', en: 'Note' },
      '/pages/0/meta/title': { de: 'Kontakte', en: 'Contacts' },
      '/sampleRecords/0/rows/0/typ': { de: 'Kunde', en: 'Customer' },
      '/recordSchemas/0/fields/1/label': { de: 'Firma', en: ' ' },
      '/pages/0/elements/0/config/emptyText': {
        de: 'Noch nichts da: ${params.q}',
        en: 'Nothing yet',
      },
    });
    expect(refused).toEqual([
      { pointer: '/recordSchemas/0/fields/2/label', reason: 'stale' },
      { pointer: '/pages/0/meta/title', reason: 'bilingual' },
      { pointer: '/sampleRecords/0/rows/0/typ', reason: 'not-a-text' },
      { pointer: '/recordSchemas/0/fields/1/label', reason: 'no-english' },
      { pointer: '/pages/0/elements/0/config/emptyText', reason: 'tokens' },
    ]);
    expect(readPointer(bundle, '/sampleRecords/0/rows/0/typ')).toBe('Kunde');
  });
});

describe('localizeTemplateData', () => {
  const zweisprachig = () =>
    applyTemplateOverlay(vorlage(), {
      '/pages/0/meta/title': { de: 'Kontakte', en: 'Contacts' },
      '/recordSchemas/0/fields/2/label': { de: 'Notiz', en: 'Note' },
      '/sampleRecords/0/rows/0/notiz': {
        de: 'Ruft lieber vormittags an',
        en: 'Prefers calls in the morning',
      },
    }).bundle;

  it('flattens data model and sample rows to one language, the pages stay bilingual', () => {
    const en = localizeTemplateData(zweisprachig(), 'en');
    expect(readPointer(en, '/recordSchemas/0/fields/2/label')).toBe('Note');
    expect(readPointer(en, '/sampleRecords/0/rows/0/notiz')).toBe('Prefers calls in the morning');
    expect(readPointer(en, '/sampleRecords/0/rows/0/typ')).toBe('Kunde');
    expect(readPointer(en, '/sampleRecords/0/rows/1/notiz')).toEqual({ $date: 'today-1' });
    expect(readPointer(en, '/pages/0/meta/title')).toEqual({
      $i18n: { de: 'Kontakte', en: 'Contacts' },
    });
    expect(hasTemplateDataTranslations(en)).toBe(false);
  });

  it('German gives back the German source, an unknown language falls back to German', () => {
    const { pages: _p, ...quelle } = vorlage();
    const { pages: _q, ...de } = localizeTemplateData(zweisprachig(), 'de');
    expect(de).toEqual(quelle);
    expect(
      readPointer(localizeTemplateData(zweisprachig(), 'fr'), '/recordSchemas/0/fields/2/label')
    ).toBe('Notiz');
  });

  it('knows whether there is anything to flatten', () => {
    expect(hasTemplateDataTranslations(vorlage())).toBe(false);
    expect(hasTemplateDataTranslations(zweisprachig())).toBe(true);
  });
});
