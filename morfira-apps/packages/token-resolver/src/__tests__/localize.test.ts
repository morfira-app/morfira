import { describe, it, expect } from 'vitest';
import { localizeDeep, localizeValue, isI18nNode } from '../localize.js';

describe('isI18nNode', () => {
  it('detects $i18n nodes', () => {
    expect(isI18nNode({ $i18n: { de: 'Hallo' } })).toBe(true);
    expect(isI18nNode({ de: 'Hallo' })).toBe(false);
    expect(isI18nNode('Hallo')).toBe(false);
    expect(isI18nNode(null)).toBe(false);
    expect(isI18nNode([{ $i18n: {} }])).toBe(false);
  });
});

describe('localizeValue', () => {
  const node = { $i18n: { de: 'Hallo', en: 'Hello' } };

  it('picks the requested locale', () => {
    expect(localizeValue(node, 'en')).toBe('Hello');
    expect(localizeValue(node, 'de')).toBe('Hallo');
  });

  it('falls back to the default locale, then first entry', () => {
    expect(localizeValue(node, 'fr')).toBe('Hallo');
    expect(localizeValue({ $i18n: { en: 'Only EN' } }, 'fr', 'de')).toBe('Only EN');
  });

  it('passes plain strings through', () => {
    expect(localizeValue('plain', 'en')).toBe('plain');
  });
});

describe('localizeDeep', () => {
  it('recursively flattens nested $i18n nodes', () => {
    const config = {
      label: { $i18n: { de: 'Umsatz', en: 'Revenue' } },
      valueColumn: 'value',
      style: { align: 'left' },
      items: [{ title: { $i18n: { de: 'A', en: 'B' } } }],
    };

    expect(localizeDeep(config, 'en')).toEqual({
      label: 'Revenue',
      valueColumn: 'value',
      style: { align: 'left' },
      items: [{ title: 'B' }],
    });
  });

  it('leaves non-i18n values untouched', () => {
    expect(localizeDeep({ a: 1, b: true, c: null }, 'en')).toEqual({ a: 1, b: true, c: null });
  });
});
