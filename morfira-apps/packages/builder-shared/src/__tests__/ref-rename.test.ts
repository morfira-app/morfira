import { describe, it, expect } from 'vitest';
import type { UiRule } from '@morfira/types';
import {
  renameRefInText,
  countRefInText,
  renameRefInElements,
  renameRefInRules,
  isValidRef,
  refRolesInRule,
} from '../ref-rename.js';

describe('renameRefInText / countRefInText (pure)', () => {
  it('rewrites tokens with field access and bare tokens', () => {
    expect(renameRefInText('${page.elements.alt.value}', 'alt', 'neu')).toBe(
      '${page.elements.neu.value}'
    );
    expect(renameRefInText('x ${page.elements.alt} y', 'alt', 'neu')).toBe(
      'x ${page.elements.neu} y'
    );
  });

  it('never touches refs that merely share a prefix', () => {
    const text = '${page.elements.alt_2.value} ${page.elements.alt.value}';
    expect(renameRefInText(text, 'alt', 'neu')).toBe(
      '${page.elements.alt_2.value} ${page.elements.neu.value}'
    );
    expect(countRefInText(text, 'alt')).toBe(1);
    expect(countRefInText(text, 'alt_2')).toBe(1);
  });

  it('counts multiple occurrences across one string', () => {
    expect(countRefInText('a=${page.elements.k.value} b=${page.elements.k.rows}', 'k')).toBe(2);
  });
});

describe('renameRefInElements (pure)', () => {
  it('patches only elements with hits, in config and data source', () => {
    const elements = [
      { id: 1, config: { title: 'Wert: ${page.elements.alt.value}' } },
      { id: 2, config: { title: 'ohne Bezug' }, data_source: { query: 'SELECT 1' } },
      {
        id: 3,
        config: { note: '${page.elements.alt}' },
        data_source: { query: 'WHERE id = ${page.elements.alt.value}' },
      },
    ];
    const { patches, count } = renameRefInElements(elements, 'alt', 'neu');
    expect(count).toBe(3);
    expect(patches.map((p) => p.id)).toEqual([1, 3]);
    expect(patches[0]?.config).toEqual({ title: 'Wert: ${page.elements.neu.value}' });
    expect(patches[1]?.dataSource).toEqual({ query: 'WHERE id = ${page.elements.neu.value}' });
  });
});

describe('renameRefInRules (pure)', () => {
  const rule = (over: Partial<UiRule>): UiRule => ({
    name: 'r',
    trigger: { type: 'value_change' },
    conditions: [],
    actions: [],
    ...over,
  });

  it('rewrites exact sourceRef/targetRef and trigger refs — never partial matches', () => {
    const rules = [
      rule({
        trigger: { type: 'value_change', sourceRef: 'alt' },
        conditions: [
          { sourceRef: 'alt', operator: '==', value: 'x' },
          { sourceRef: 'alt_2', operator: '==', value: 'y' },
        ],
        actions: [{ type: 'hide', targetRef: 'alt' }],
      }),
    ];
    const { rules: next, count } = renameRefInRules(rules, 'alt', 'neu');
    expect(count).toBe(3);
    expect(next[0]?.trigger.sourceRef).toBe('neu');
    expect(next[0]?.conditions[0]?.sourceRef).toBe('neu');
    expect(next[0]?.conditions[1]?.sourceRef).toBe('alt_2');
    expect(next[0]?.actions[0]?.targetRef).toBe('neu');
  });

  it('rewrites tokens embedded in action params and leaves clean rules untouched', () => {
    const withToken = rule({
      actions: [
        { type: 'set_value', targetRef: 'ziel', params: { value: '${page.elements.alt.value}' } },
      ],
    });
    const clean = rule({ actions: [{ type: 'hide', targetRef: 'anderes' }] });
    const { rules: next, count } = renameRefInRules([withToken, clean], 'alt', 'neu');
    expect(count).toBe(1);
    expect(next[0]?.actions[0]?.params?.['value']).toBe('${page.elements.neu.value}');
    expect(next[1]).toBe(clean);
  });
});

describe('isValidRef (pure)', () => {
  it('accepts word chars and dashes, rejects empties and token chars', () => {
    expect(isValidRef('kunde_2')).toBe(true);
    expect(isValidRef('a-b')).toBe(true);
    expect(isValidRef('')).toBe(false);
    expect(isValidRef('a.b')).toBe(false);
    expect(isValidRef('a}b')).toBe(false);
  });
});

describe('refRolesInRule (pure, ADR 0473)', () => {
  const regel = (teil: Partial<UiRule>): UiRule => ({
    name: 'r',
    trigger: { type: 'value_change' },
    conditions: [],
    actions: [],
    ...teil,
  });

  it('nennt jede Stelle, an der die Regel das Element anspricht', () => {
    const r = regel({
      trigger: { type: 'value_change', sourceRef: 'filme' },
      conditions: [{ sourceRef: 'filme', operator: 'not_empty', value: '' }],
      actions: [{ type: 'show', targetRef: 'filme' }],
    });
    expect(refRolesInRule(r, 'filme')).toEqual(['trigger', 'condition', 'action']);
  });

  it('zählt einen Token im Wert als Bezug', () => {
    const r = regel({
      actions: [
        {
          type: 'set_value',
          targetRef: 'titel',
          params: { value: '${page.elements.filme.value.titel}' },
        },
      ],
    });
    expect(refRolesInRule(r, 'filme')).toEqual(['token']);
    expect(refRolesInRule(r, 'titel')).toEqual(['action']);
  });

  it('Gut-Fall: ein Ref mit gleichem Anfang ist kein Bezug, ein leerer Ref nie', () => {
    const r = regel({
      trigger: { type: 'value_change', sourceRef: 'filme_2' },
      actions: [{ type: 'hide', targetRef: 'filmeliste' }],
    });
    expect(refRolesInRule(r, 'filme')).toEqual([]);
    expect(refRolesInRule(r, '')).toEqual([]);
  });
});
