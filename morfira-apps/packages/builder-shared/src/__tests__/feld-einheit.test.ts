import { describe, it, expect } from 'vitest';
import { einheitAlsZusatz, formatAusFeld, type FormatFeld } from '../spalten-format.js';

/**
 * ADR 0485 — unit as an addition in the form field. The same detection as the column format
 * (ADR 0477): the cases are labels from the five demo bundles (25 number fields with parentheses,
 * none with `unit`).
 */
const zahl = (over: Partial<FormatFeld> = {}): FormatFeld => ({
  name: 'f',
  type: 'number',
  ...over,
});

describe('einheitAlsZusatz', () => {
  it('Geld aus der Beschriftung → €, Beschriftung ohne Klammer', () => {
    expect(einheitAlsZusatz(zahl({ label: 'Angebot netto (EUR)' }))).toEqual({
      zusatz: '€',
      beschriftung: 'Angebot netto',
    });
    expect(einheitAlsZusatz(zahl({ label: 'Material (€)' }))).toEqual({
      zusatz: '€',
      beschriftung: 'Material',
    });
  });

  it('Prozent aus der Beschriftung → %', () => {
    expect(einheitAlsZusatz(zahl({ label: 'MwSt.-Satz (%)' }))).toEqual({
      zusatz: '%',
      beschriftung: 'MwSt.-Satz',
    });
  });

  it('Geld je Einheit behält den Rest: „(EUR/Std)“ → €/Std', () => {
    expect(einheitAlsZusatz(zahl({ label: 'Kostensatz (EUR/Std)' }))).toEqual({
      zusatz: '€/Std',
      beschriftung: 'Kostensatz',
    });
  });

  it('andere Klammern sind keine Einheit — nichts geraten', () => {
    for (const label of [
      'Wochenstunden (Soll)',
      'Stunden (leer = 8)',
      'Dachfläche (m²)',
      'Intervall (Monate)',
      'Temperatur (°C)',
      'Lohnanteil (netto)',
    ]) {
      expect(einheitAlsZusatz(zahl({ label }))).toBeNull();
    }
  });

  it('unit am Feld gilt ganz und schlägt die Beschriftung', () => {
    expect(einheitAlsZusatz(zahl({ label: 'Dachfläche (m²)', unit: 'm²' }))).toEqual({
      zusatz: 'm²',
    });
    expect(einheitAlsZusatz(zahl({ label: 'Netto', unit: 'EUR netto' }))).toEqual({
      zusatz: '€ netto',
    });
    expect(einheitAlsZusatz(zahl({ unit: '  ' }))).toBeNull();
  });

  it('nur Zahlenfelder', () => {
    expect(einheitAlsZusatz({ name: 'f', type: 'text', label: 'Preis (EUR)' })).toBeNull();
    expect(einheitAlsZusatz({ name: 'f', type: 'select', unit: '€' })).toBeNull();
  });

  it('erkennt Geld genau dort, wo das Spaltenformat es erkennt', () => {
    for (const label of [
      'Netto (EUR)',
      'Fortschritt (%)',
      'Wochenstunden (Soll)',
      'Intervall (Monate)',
    ]) {
      const spalte = formatAusFeld(zahl({ label })).formatter?.type;
      const zusatz = einheitAlsZusatz(zahl({ label }))?.zusatz;
      expect(spalte === 'money' || spalte === 'percent').toBe(zusatz !== undefined);
    }
  });
});
