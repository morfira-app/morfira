import { describe, it, expect } from 'vitest';
import {
  ELEMENT_TYPES_WITH_INITIAL_VALUE,
  initialElementValue,
  initialValuesFor,
  isInitialValueSet,
  resolveDefaultText,
  withoutMissingParams,
} from '../element-initial-values.js';

/** A resolver as in the context: replace known tokens, leave unknown ones standing. */
const resolver =
  (werte: Record<string, string>) =>
  (template: string): string =>
    template.replace(/\$\{([^}]+)\}/g, (m, key: string) => werte[key] ?? m);

const leer = resolver({});

describe('withoutMissingParams', () => {
  it('entfernt fehlende URL-Parameter und lässt andere Tokens stehen', () => {
    expect(withoutMissingParams('${params.vid}')).toBe('');
    expect(withoutMissingParams('Kunde ${params.k}')).toBe('Kunde ');
    expect(withoutMissingParams('${page.elements.tippfehler.value}')).toBe(
      '${page.elements.tippfehler.value}'
    );
  });
});

describe('resolveDefaultText', () => {
  it('ist leer ohne Vorgabe und löst Tokens auf', () => {
    expect(resolveDefaultText(leer, undefined)).toBe('');
    expect(resolveDefaultText(leer, 42)).toBe('');
    expect(resolveDefaultText(resolver({ 'params.vid': 'a1' }), '${params.vid}')).toBe('a1');
    expect(resolveDefaultText(leer, '${params.vid}')).toBe('');
  });
});

describe('initialElementValue — die Form je Element-Typ', () => {
  it('Text, Zahl, JSON', () => {
    expect(initialElementValue('input', { defaultValue: 'x' }, leer)).toEqual({
      value: 'x',
      _type: 'text',
    });
    expect(initialElementValue('number-input', { defaultValue: '5' }, leer)).toEqual({
      value: '5',
      _type: 'number',
    });
    expect(initialElementValue('json-field', {}, leer)).toEqual({ value: '', _type: 'json' });
  });

  it('Auswahl mit Beschriftung aus festen Optionen — der Fall der Core-Console-Übersicht', () => {
    const config = {
      defaultValue: '24h',
      staticData: [
        { label: '1 Stunde', value: '1h' },
        { label: '24 Stunden', value: '24h' },
      ],
    };
    expect(initialElementValue('dropdown', config, leer)).toEqual({
      value: '24h',
      _type: 'select',
      label: '24 Stunden',
    });
    expect(initialElementValue('dropdown', { defaultValue: '24h' }, leer)).toEqual({
      value: '24h',
      _type: 'select',
    });
  });

  it('Datum mit Jahr, Monat, Tag', () => {
    expect(initialElementValue('datepicker', { defaultValue: '2026-09-17' }, leer)).toEqual({
      value: '2026-09-17',
      _type: 'date',
      year: 2026,
      month: 9,
      day: 17,
    });
  });

  it('Umschalter nach defaultOn, Zeitraum, Auswahlliste', () => {
    expect(initialElementValue('toggle', { defaultOn: true }, leer)).toEqual({
      value: 'true',
      _type: 'toggle',
    });
    expect(initialElementValue('toggle', { onValue: 'ja', offValue: 'nein' }, leer)).toEqual({
      value: 'nein',
      _type: 'toggle',
    });
    expect(
      initialElementValue(
        'date-range',
        { defaultFrom: '${sys.TODAY}' },
        resolver({ 'sys.TODAY': '2026-09-17' })
      )
    ).toEqual({
      value: { from: '2026-09-17', to: '' },
      from: '2026-09-17',
      to: '',
      _type: 'date-range',
    });
    expect(initialElementValue('transfer-list', { defaultSelected: ['a'] }, leer)).toEqual({
      value: ['a'],
      _type: 'transfer-list',
    });
  });

  it('kennt nur Eingabe-Elemente', () => {
    expect(initialElementValue('table', { defaultValue: 'x' }, leer)).toBeUndefined();
    expect(ELEMENT_TYPES_WITH_INITIAL_VALUE).toContain('dropdown');
    expect(ELEMENT_TYPES_WITH_INITIAL_VALUE).not.toContain('table');
  });
});

describe('isInitialValueSet — die Grenze', () => {
  it('leer heißt nicht gesetzt, in jeder Form', () => {
    expect(isInitialValueSet({ value: '', _type: 'text' })).toBe(false);
    expect(isInitialValueSet({ value: [], _type: 'transfer-list' })).toBe(false);
    expect(isInitialValueSet({ value: { from: '', to: '' }, _type: 'date-range' })).toBe(false);
    expect(isInitialValueSet({ value: null, _type: 'multiselect' })).toBe(false);
    expect(isInitialValueSet({ value: '0', _type: 'number' })).toBe(true);
    expect(isInitialValueSet({ value: { from: '2026-01-01', to: '' }, _type: 'date-range' })).toBe(
      true
    );
  });
});

describe('initialValuesFor — die Vorbelegung einer Seite', () => {
  const seite = [
    { element_type: 'dropdown', ref_name: 'window', config: { defaultValue: '24h' } },
    { element_type: 'input', ref_name: 'tr_id', config: {} },
    { element_type: 'input', ref_name: 'agents_vid', config: { defaultValue: '${params.vid}' } },
    { element_type: 'table', ref_name: 'liste', config: {} },
    { element_type: 'input', ref_name: null, config: { defaultValue: 'ohne Namen' } },
  ];

  it('belegt nur nicht leere Anfangswerte vor', () => {
    // `tr_id` stays out: `/traces/${page.elements.tr_id.value}` should wait, not ask for `/traces/`.
    expect(initialValuesFor(seite, {}, leer)).toEqual({
      window: { value: '24h', _type: 'select' },
    });
  });

  it('nimmt den URL-Parameter mit, wenn es ihn gibt', () => {
    expect(initialValuesFor(seite, {}, resolver({ 'params.vid': 'a1' }))['agents_vid']).toEqual({
      value: 'a1',
      _type: 'text',
    });
  });

  it('lässt stehen, was der Browser schon schickt — auch einen geleerten Wert', () => {
    expect(initialValuesFor(seite, { window: { value: '', _type: 'select' } }, leer)).toEqual({});
  });
});
