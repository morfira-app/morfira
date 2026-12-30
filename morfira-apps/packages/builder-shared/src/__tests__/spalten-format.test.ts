import { describe, it, expect } from 'vitest';
import {
  auswahlBeschriftungen,
  auswahlMitKennungen,
  formatAusFeld,
  formateAusDatenmodell,
  formatHinweisText,
  spaltenTabelle,
  type FormatFeld,
} from '../spalten-format.js';

/**
 * ADR 0477 — format from the data model. The cases come from the five demo bundles (state of the
 * instance 2026-11-18): Dachdeckerei and Architekturbüro write the currency into the label,
 * Elektro and Physio store select values as identifiers (`stoerung`, `in_arbeit`).
 */
const feld = (over: Partial<FormatFeld> & { type: string }): FormatFeld => ({ name: 'f', ...over });

describe('formatAusFeld — je Formatart', () => {
  it('Auswahl → Plakette; lesbare Werte ohne Hinweis', () => {
    const f = formatAusFeld(
      feld({ name: 'status', type: 'select', options: ['Anfrage', 'In Arbeit', 'Fertig'] })
    );
    expect(f).toEqual({ formatter: { type: 'badge' } });
  });

  it('Auswahl mit Kennungen ohne Beschriftung → Plakette und Hinweis mit den Werten', () => {
    const f = formatAusFeld(
      feld({ name: 'art', type: 'select', options: ['neubau', 'altbau', 'stoerung', 'pruefung'] })
    );
    expect(f.formatter).toEqual({ type: 'badge' });
    expect(f.hinweis).toEqual({
      feld: 'art',
      art: 'auswahl_ohne_beschriftung',
      werte: ['neubau', 'altbau', 'stoerung', 'pruefung'],
    });
  });

  it('ein Unterstrich genügt für den Verdacht — auch neben lesbaren Werten', () => {
    const f = formatAusFeld(
      feld({ name: 'status', type: 'select', options: ['Offen', 'in_arbeit'] })
    );
    expect(f.hinweis?.werte).toEqual(['Offen', 'in_arbeit']);
  });

  it('kurze valueMeanings werden Beschriftungen; lange Erklärungen nicht', () => {
    const f = formatAusFeld(
      feld({
        name: 'status',
        type: 'select',
        options: ['in_arbeit', 'x'],
        valueMeanings: {
          in_arbeit: 'In Arbeit',
          x: 'Storniert, weil der Kunde abgesagt hat und keine Rechnung gestellt werden darf',
        },
      })
    );
    expect(f.formatter).toEqual({ type: 'badge', params: { labels: { in_arbeit: 'In Arbeit' } } });
    // `x` has only a description, no label — it continues to be reported.
    expect(f.hinweis?.werte).toEqual(['x']);
  });

  it('Auswahl, deren Kennungen alle beschriftet sind → kein Hinweis', () => {
    const f = formatAusFeld(
      feld({
        type: 'select',
        options: ['a_1', 'b_2'],
        valueMeanings: { a_1: 'Erster', b_2: 'Zweiter' },
      })
    );
    expect(f.hinweis).toBeUndefined();
  });

  it('Geld aus der Einheit am Feld oder aus der Beschriftung', () => {
    const geld = { formatter: { type: 'money', params: { currency: 'EUR', precision: 2 } } };
    expect(formatAusFeld(feld({ type: 'number', unit: '€' }))).toMatchObject(geld);
    expect(formatAusFeld(feld({ type: 'number', unit: 'EUR netto' }))).toMatchObject(geld);
    expect(formatAusFeld(feld({ type: 'number', label: 'Angebot netto (EUR)' }))).toMatchObject(
      geld
    );
    expect(formatAusFeld(feld({ type: 'number', label: 'Preis (€)' }))).toMatchObject(geld);
    expect(formatAusFeld(feld({ type: 'number', label: 'Kostensatz (EUR/Std)' }))).toMatchObject(
      geld
    );
    expect(formatAusFeld(feld({ type: 'number', label: 'Stundensatz (netto, €)' }))).toMatchObject(
      geld
    );
    expect(formatAusFeld(feld({ type: 'number', unit: '€' })).align).toBe('right');
  });

  it('Prozent aus Einheit oder Beschriftung — der Wert ist schon in Prozent', () => {
    const p = { formatter: { type: 'percent', params: { factor: false } } };
    expect(formatAusFeld(feld({ type: 'number', unit: '%' }))).toMatchObject(p);
    expect(formatAusFeld(feld({ type: 'number', label: 'MwSt.-Satz (%)' }))).toMatchObject(p);
  });

  it('eine andere Einheit am Feld wird Zusatz; in der Beschriftung nicht (keine sichere Einheit)', () => {
    expect(formatAusFeld(feld({ type: 'number', unit: 'Stunden' })).formatter).toEqual({
      type: 'number',
      params: { suffix: ' Stunden' },
    });
    // “Restmenge (Charge)” and “Wochenstunden (Soll)”: the parenthesis there is not a unit.
    expect(formatAusFeld(feld({ type: 'number', label: 'Restmenge (Charge)' })).formatter).toEqual({
      type: 'number',
    });
  });

  it('Jahre und Nummern bleiben ohne Format — „2.005“ wäre falsch', () => {
    for (const f of [
      feld({ name: 'baujahr_dach', type: 'number', label: 'Baujahr des Dachs' }),
      feld({ name: 'pos_nr', type: 'number', label: 'Pos.-Nr.' }),
      feld({ name: 'abschlag_nr', type: 'number' }),
      feld({ name: 'x', type: 'number', label: 'Abschlag Nr.' }),
    ]) {
      expect(formatAusFeld(f).formatter, f.name).toBeUndefined();
      expect(formatAusFeld(f).hinweis, f.name).toBeUndefined();
    }
  });

  it('eine Zahl, die nach Geld klingt, aber keine Währung nennt → Zahl und Hinweis, nie Geld', () => {
    const f = formatAusFeld(
      feld({ name: 'einheitspreis', type: 'number', label: 'Einheitspreis' })
    );
    expect(f.formatter).toEqual({ type: 'number' });
    expect(f.hinweis).toEqual({ feld: 'einheitspreis', art: 'geld_ohne_einheit' });
  });

  it('eine gewöhnliche Zahl → Zahl in der Anzeigesprache, ohne Hinweis', () => {
    expect(formatAusFeld(feld({ name: 'menge', type: 'number', label: 'Menge' }))).toEqual({
      formatter: { type: 'number' },
      align: 'right',
    });
  });

  it('Datum, Zeitpunkt, Ja/Nein', () => {
    expect(formatAusFeld(feld({ type: 'date' })).formatter).toEqual({
      type: 'datetime',
      params: { dateStyle: 'medium' },
    });
    expect(formatAusFeld(feld({ type: 'datetime' })).formatter).toEqual({
      type: 'datetime',
      params: { dateStyle: 'medium', timeStyle: 'short' },
    });
    expect(formatAusFeld(feld({ type: 'boolean' }))).toEqual({
      formatter: { type: 'tickCross', params: { allowEmpty: true } },
      align: 'center',
    });
  });

  it('Text, Beziehung und Unbekanntes bekommen nichts (Gut-Fall gegen Fehlalarm)', () => {
    for (const type of ['text', 'reference', 'json', '']) {
      expect(formatAusFeld(feld({ type }))).toEqual({});
    }
    expect(formatAusFeld({ name: 'ohne_typ' })).toEqual({});
  });
});

describe('Einheiten bleiben Text (AP 1.4 Folgerung d, ADR 0491)', () => {
  it('ein Auswahlfeld „Einheit“ bekommt keine Plakette — Name oder Beschriftung', () => {
    expect(
      formatAusFeld(feld({ name: 'einheit', type: 'select', options: ['Stk', 'm', 'kg'] }))
    ).toEqual({});
    expect(
      formatAusFeld(feld({ name: 'me', type: 'select', label: 'Mengeneinheit', options: ['Stk'] }))
    ).toEqual({});
    // A state with “einheit” (unit) in its name stays a badge — only the unit itself is text.
    expect(
      formatAusFeld(feld({ name: 'einheit_status', type: 'select', options: ['Offen'] }))
    ).toEqual({ formatter: { type: 'badge' } });
  });
});

describe('formateAusDatenmodell — über die Spalten einer Tabelle', () => {
  const FELDER: FormatFeld[] = [
    { name: 'titel', type: 'text', label: 'Titel' },
    { name: 'status', type: 'select', options: ['offen', 'in_arbeit', 'erledigt'] },
    { name: 'betrag', type: 'number', label: 'Betrag (€)' },
    { name: 'eingang', type: 'date', label: 'Eingang' },
    { name: 'kunde', type: 'reference' },
  ];

  it('ergänzt drei Formate und meldet die fehlenden Beschriftungen', () => {
    const r = formateAusDatenmodell(
      [
        { field: 'titel', title: 'Titel' },
        { field: 'status', title: 'Status' },
        { field: 'betrag', title: 'Betrag' },
        { field: 'eingang', title: 'Eingang' },
      ],
      FELDER
    );
    expect(r.ergaenzt).toEqual([
      { feld: 'status', format: 'badge' },
      { feld: 'betrag', format: 'money' },
      { feld: 'eingang', format: 'datetime' },
    ]);
    expect(r.spalten[0]).toEqual({ field: 'titel', title: 'Titel' });
    expect(r.spalten[2]).toEqual({
      field: 'betrag',
      title: 'Betrag',
      formatter: { type: 'money', params: { currency: 'EUR', precision: 2 } },
      align: 'right',
    });
    expect(r.hinweise).toEqual([
      {
        feld: 'status',
        art: 'auswahl_ohne_beschriftung',
        werte: ['offen', 'in_arbeit', 'erledigt'],
      },
    ]);
  });

  it('ein gesetztes Format bleibt, wie es ist — auch ein „falsches“, ein leeres und null', () => {
    const gesetzt = [
      { field: 'betrag', formatter: { type: 'number', params: { precision: 0 } } },
      { field: 'status', formatter: {} },
      { field: 'titel', formatter: null },
      { field: 'eingang', formatter: { type: 'relativeTime' }, align: 'left' },
    ];
    const r = formateAusDatenmodell(gesetzt, FELDER);
    expect(r.spalten).toEqual(gesetzt);
    expect(r.ergaenzt).toEqual([]);
    expect(r.hinweise).toEqual([]);
  });

  it('eine gesetzte Ausrichtung bleibt', () => {
    const r = formateAusDatenmodell([{ field: 'betrag', align: 'left' }], FELDER);
    expect(r.spalten[0]).toMatchObject({ align: 'left', formatter: { type: 'money' } });
  });

  it('SQL-Alias, Systemspalte, Verweis-Label und berechnete Spalte bleiben leer', () => {
    const spalten = [
      { field: 'kunde_label', title: 'Kunde' },
      { field: 'record_key', title: 'Schlüssel' },
      { field: 'summe_offen', title: 'Offen' },
      { field: 'betrag', computed: { op: 'multiply', fields: ['betrag', 'menge'] } },
      { field: 'kunde', title: 'Kunde' },
      { title: 'ohne Feld' },
    ];
    const r = formateAusDatenmodell(spalten, FELDER);
    expect(r.spalten).toEqual(spalten);
    expect(r.ergaenzt).toEqual([]);
  });

  it('`nur` begrenzt auf die genannten Spalten — der Rest bleibt unberührt', () => {
    const r = formateAusDatenmodell([{ field: 'status' }, { field: 'betrag' }], FELDER, {
      nur: (f) => f === 'betrag',
    });
    expect(r.spalten[0]).toEqual({ field: 'status' });
    expect(r.ergaenzt).toEqual([{ feld: 'betrag', format: 'money' }]);
    // The hint belongs to the touched column; `status` was not touched.
    expect(r.hinweise).toEqual([]);
  });

  it('meldet ein Feld nur einmal, auch wenn es zweimal als Spalte steht', () => {
    const r = formateAusDatenmodell([{ field: 'status' }, { field: 'status' }], FELDER);
    expect(r.hinweise).toHaveLength(1);
    expect(r.ergaenzt).toHaveLength(2);
  });

  it('lässt die übergebenen Spalten unverändert (rein)', () => {
    const spalten = [{ field: 'betrag' }];
    formateAusDatenmodell(spalten, FELDER);
    expect(spalten).toEqual([{ field: 'betrag' }]);
  });
});

describe('spaltenTabelle', () => {
  it('nur eine record-Quelle nennt die Tabelle ihrer Felder', () => {
    expect(spaltenTabelle({ type: 'record', collection: 'auftraege' })).toBe('auftraege');
    expect(spaltenTabelle({ type: 'record', collection: 'fremd.kunden' })).toBe('fremd.kunden');
    expect(spaltenTabelle({ type: 'sql', query: 'SELECT * FROM auftraege' })).toBeNull();
    // Even a stray `collection` key does not turn an SQL source into a field mapping.
    expect(spaltenTabelle({ type: 'sql', query: 'SELECT 1', collection: 'auftraege' })).toBeNull();
    expect(spaltenTabelle({ type: 'record', collection: '  ' })).toBeNull();
    expect(spaltenTabelle(null)).toBeNull();
  });
});

describe('formatHinweisText', () => {
  it('nennt Feld und Werte bzw. den Ausweg', () => {
    expect(
      formatHinweisText({ feld: 'art', art: 'auswahl_ohne_beschriftung', werte: ['neubau'] })
    ).toMatch(/^art: .*\(neubau\).*params\.labels/);
    expect(formatHinweisText({ feld: 'ek', art: 'geld_ohne_einheit' })).toMatch(/^ek: .*money/);
  });
  it('sagt den Weg aus E7: neue Felder lesbar anlegen, vorhandene Daten über Beschriftungen (ADR 0491)', () => {
    const kennung = formatHinweisText({
      feld: 'art',
      art: 'auswahl_ohne_beschriftung',
      werte: ['in_arbeit'],
    });
    expect(kennung).toMatch(
      /NEW field, define readable options instead \("In Arbeit", not "in_arbeit"\)/
    );
    expect(kennung).toContain('design.feinschliff #1');
    // Since ADR 0496, `define_collection` sets the unit — the hint names the way there.
    const geld = formatHinweisText({ feld: 'ek', art: 'geld_ohne_einheit' });
    expect(geld).toMatch(/unit via define_collection/);
    expect(geld).toContain('"unit": "€"');
  });
});

// ADR 0486 (E7, level 1): “lowercase” alone is not an identifier — the false alarms from AP 1.4.
describe('auswahlMitKennungen', () => {
  const auswahl = (options: string[], extra: Partial<FormatFeld> = {}) =>
    auswahlMitKennungen({ name: 'f', type: 'select', options, ...extra });

  it('meldet Unterstrich, Ziffer am Wort und Umlaut-Umschrift', () => {
    expect(auswahl(['offen', 'in_arbeit'])?.werte).toEqual(['offen', 'in_arbeit']);
    expect(auswahl(['stufe1', 'stufe2'])).not.toBeNull();
    expect(auswahl(['meister', 'buero'])).not.toBeNull();
    expect(auswahl(['neubau', 'stoerung'])).not.toBeNull();
    expect(auswahl(['aktiv', 'ungueltig'])).not.toBeNull();
  });

  it('lesbares Deutsch bleibt still — auch klein geschrieben', () => {
    expect(auswahl(['morgens', 'abends'])).toBeNull();
    expect(auswahl(['offen', 'erledigt'])).toBeNull();
    expect(auswahl(['wartend', 'terminiert', 'erledigt'])).toBeNull();
    expect(auswahl(['neue', 'aktuell', 'manuell'])).toBeNull();
    // A real umlaut in the list: a transliteration would be chance.
    expect(auswahl(['sonnig', 'bewölkt', 'feucht'])).toBeNull();
    expect(auswahl(['Offen', 'In Arbeit'])).toBeNull();
  });

  it('beschriftete Kennungen und Nicht-Auswahlfelder bleiben still', () => {
    expect(auswahl(['in_arbeit'], { valueMeanings: { in_arbeit: 'In Arbeit' } })).toBeNull();
    expect(auswahlMitKennungen({ name: 'f', type: 'text' })).toBeNull();
  });
});

describe('auswahlBeschriftungen — dieselbe Regel für Plakette und Formular (BA18)', () => {
  it('kurze Bedeutungen werden zur Beschriftung, getrimmt', () => {
    expect(auswahlBeschriftungen({ in_arbeit: ' In Arbeit ', offen: 'Offen' })).toEqual({
      in_arbeit: 'In Arbeit',
      offen: 'Offen',
    });
  });

  it('lange, mehrzeilige, leere und fremde Einträge fallen weg — der Wert bleibt sichtbar', () => {
    expect(
      auswahlBeschriftungen({
        lang: 'x'.repeat(41),
        grenze: 'y'.repeat(40),
        zeilen: 'Erste\nZweite',
        leer: '  ',
        zahl: 3,
      })
    ).toEqual({ grenze: 'y'.repeat(40) });
  });

  it('ohne Bedeutungen ein leeres Verzeichnis', () => {
    expect(auswahlBeschriftungen(undefined)).toEqual({});
    expect(auswahlBeschriftungen(null)).toEqual({});
  });

  it('die Plakette der Tabelle liest genau diese Beschriftungen', () => {
    const valueMeanings = { in_arbeit: 'In Arbeit', storniert: 'z'.repeat(60) };
    const f = formatAusFeld(
      feld({ type: 'select', options: ['in_arbeit', 'storniert'], valueMeanings })
    );
    expect(f.formatter?.params?.['labels']).toEqual(auswahlBeschriftungen(valueMeanings));
  });
});
