// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  feldBreiteVoll,
  feldIstLang,
  feldZusatz,
  formularAbschnitte,
  formularArt,
  type RasterFeld,
} from '../formular-raster.js';

/**
 * GUARD for ADR 0485 (“Formular” (form)) — the rule, pure. The fields come from
 * the five demo bundles (customers of the roofing company, employees, material, defects of the architecture firm).
 */
const feld = (over: Partial<RasterFeld> & { type: string }): RasterFeld => ({
  name: 'f',
  ...over,
});

describe('formularArt — ausdrücklich gewinnt, sonst die Generation', () => {
  it('ohne Angabe: Generation 1 eine Spalte, ab 2 von selbst', () => {
    expect(formularArt(undefined, 1)).toBe('spalte');
    expect(formularArt(undefined, 2)).toBe('auto');
    expect(formularArt('', 2)).toBe('auto');
  });
  it('column, grid und auto gelten in jeder Generation', () => {
    for (const g of [1, 2]) {
      expect(formularArt('column', g)).toBe('spalte');
      expect(formularArt('grid', g)).toBe('raster');
      expect(formularArt('auto', g)).toBe('auto');
    }
  });
});

describe('feldIstLang — was die ganze Zeile braucht', () => {
  it('Textbereich, JSON, Mehrfachauswahl', () => {
    for (const type of ['textarea', 'json', 'multiselect'])
      expect(feldIstLang(feld({ type }))).toBe(true);
  });
  it('kurze Typen stehen halb', () => {
    for (const type of ['number', 'date', 'datetime', 'boolean', 'password', 'reference']) {
      expect(feldIstLang(feld({ type, label: 'Kurz' }))).toBe(false);
    }
  });
  it('Text: nach Höchstlänge, sonst nach Name oder Beschriftung', () => {
    expect(feldIstLang(feld({ type: 'text', name: 'plz', label: 'PLZ' }))).toBe(false);
    expect(
      feldIstLang(feld({ type: 'text', name: 'strasse', label: 'Straße und Hausnummer' }))
    ).toBe(true);
    expect(feldIstLang(feld({ type: 'text', name: 'notiz', label: 'Notiz' }))).toBe(true);
    expect(feldIstLang(feld({ type: 'text', name: 'x', label: 'Bezeichnung' }))).toBe(true);
    expect(feldIstLang(feld({ type: 'text', name: 'x', maxLength: 200 }))).toBe(true);
    // A short maximum length says “short”, even if the name sounds like running text.
    expect(feldIstLang(feld({ type: 'text', name: 'titel', maxLength: 40 }))).toBe(false);
  });
  it('lange Beschriftung → volle Breite, in jedem Typ', () => {
    expect(feldIstLang(feld({ type: 'date', label: 'Unterweisung Absturzsicherung bis' }))).toBe(
      true
    );
    expect(
      feldIstLang(feld({ type: 'text', label: 'Leitweg-ID (öffentliche Auftraggeber)' }))
    ).toBe(true);
  });
  it('Auswahl mit langen Werten → volle Breite', () => {
    expect(feldIstLang(feld({ type: 'select', options: ['Kabel', 'Leuchten'] }))).toBe(false);
    expect(
      feldIstLang(feld({ type: 'select', options: ['Kurz', 'Dachrinne und Fallrohr erneuern'] }))
    ).toBe(true);
  });
  it('fullWidth entscheidet ausdrücklich', () => {
    expect(feldIstLang(feld({ type: 'textarea', fullWidth: false }))).toBe(false);
    expect(feldIstLang(feld({ type: 'number', fullWidth: true }))).toBe(true);
  });
});

describe('feldBreiteVoll — ein festes Raster bleibt, wie es gebaut wurde', () => {
  const notiz = feld({ type: 'textarea' });
  it('eine Spalte kennt keine Breite', () => {
    expect(feldBreiteVoll(notiz, 'spalte')).toBe(false);
  });
  it('festes Raster: nur die ausdrückliche Angabe', () => {
    expect(feldBreiteVoll(notiz, 'raster')).toBe(false);
    expect(feldBreiteVoll({ ...notiz, fullWidth: true }, 'raster')).toBe(true);
  });
  it('von selbst: die Regel', () => {
    expect(feldBreiteVoll(notiz, 'auto')).toBe(true);
  });
});

describe('formularAbschnitte — Überschrift vor dem Feld', () => {
  const felder = ['name', 'strasse', 'plz', 'telefon'].map((name) => ({ name }));
  it('ohne Gruppen: ein Abschnitt ohne Titel', () => {
    expect(formularAbschnitte(felder, undefined)).toEqual([{ titel: null, felder }]);
  });
  it('teilt vor den genannten Feldern, die Reihenfolge bleibt', () => {
    const a = formularAbschnitte(felder, [
      { field: 'strasse', title: 'Anschrift' },
      { field: 'telefon', title: ' Kontakt ' },
    ]);
    expect(a.map((x) => [x.titel, x.felder.map((f) => f.name)])).toEqual([
      [null, ['name']],
      ['Anschrift', ['strasse', 'plz']],
      ['Kontakt', ['telefon']],
    ]);
  });
  it('Gruppe vor dem ersten Feld: kein leerer Abschnitt davor', () => {
    const a = formularAbschnitte(felder, [{ field: 'name', title: 'Kunde' }]);
    expect(a).toHaveLength(1);
    expect(a[0]!.titel).toBe('Kunde');
  });
  it('unbekanntes Feld, leerer Titel, Unsinn: still übergangen', () => {
    const a = formularAbschnitte(felder, [
      { field: 'gibtsnicht', title: 'X' },
      { field: 'plz', title: '  ' },
      'kaputt',
      null,
    ]);
    expect(a).toEqual([{ titel: null, felder }]);
    expect(formularAbschnitte(felder, { field: 'plz' })).toEqual([{ titel: null, felder }]);
  });
});

describe('feldZusatz — Einheit rechts im Feld', () => {
  const netto = feld({ type: 'number', name: 'netto', label: 'Netto (EUR)' });
  it('aus der Beschriftung erst ab Generation 2 — sonst bliebe die Beschriftung nicht dieselbe', () => {
    expect(feldZusatz(netto, 1)).toEqual({ zusatz: null, beschriftung: 'Netto (EUR)' });
    expect(feldZusatz(netto, 2)).toEqual({ zusatz: '€', beschriftung: 'Netto' });
  });
  it('unit des Datenmodells ab Generation 2', () => {
    const flaeche = { ...feld({ type: 'number', label: 'Dachfläche' }), unit: 'm²' };
    expect(feldZusatz(flaeche, 1).zusatz).toBeNull();
    expect(feldZusatz(flaeche, 2)).toEqual({ zusatz: 'm²', beschriftung: 'Dachfläche' });
  });
  it('suffix ist ausdrücklich: jede Generation, leer = keiner', () => {
    expect(feldZusatz({ ...netto, suffix: 'brutto €' }, 1)).toEqual({
      zusatz: 'brutto €',
      beschriftung: 'Netto (EUR)',
    });
    expect(feldZusatz({ ...netto, suffix: '' }, 2)).toEqual({
      zusatz: null,
      beschriftung: 'Netto (EUR)',
    });
  });
  it('keine Einheit, kein Zusatz; Beschriftung fällt auf den Namen zurück', () => {
    expect(feldZusatz(feld({ type: 'text', name: 'ort' }), 2)).toEqual({
      zusatz: null,
      beschriftung: 'ort',
    });
  });
});
