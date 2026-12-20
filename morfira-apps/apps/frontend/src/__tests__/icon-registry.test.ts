// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseIconValue, toIconValue } from '../features/icons/types.js';
import {
  getIconSet,
  listIconSets,
  registerIconSet,
  renderIcon,
} from '../features/icons/registry.js';

describe('parseIconValue', () => {
  it('parses a qualified value', () => {
    expect(parseIconValue('boxicons:bx-home')).toEqual({ setId: 'boxicons', name: 'bx-home' });
  });

  it('splits on the first colon only', () => {
    expect(parseIconValue('set:a:b')).toEqual({ setId: 'set', name: 'a:b' });
  });

  it('returns null for empty, legacy or malformed values', () => {
    expect(parseIconValue(undefined)).toBeNull();
    expect(parseIconValue('')).toBeNull();
    expect(parseIconValue('layout-dashboard')).toBeNull();
    expect(parseIconValue(':leading')).toBeNull();
    expect(parseIconValue('trailing:')).toBeNull();
  });
});

describe('toIconValue', () => {
  it('joins set id and name', () => {
    expect(toIconValue('boxicons', 'bx-home')).toBe('boxicons:bx-home');
  });

  it('round-trips with parseIconValue', () => {
    expect(parseIconValue(toIconValue('lucide', 'home'))).toEqual({
      setId: 'lucide',
      name: 'home',
    });
  });
});

describe('icon registry', () => {
  it('registers, looks up and lists sets', () => {
    registerIconSet({ id: 'test', label: 'Test', names: ['a', 'b'], render: (n) => `icon:${n}` });
    expect(getIconSet('test')?.label).toBe('Test');
    expect(listIconSets().some((s) => s.id === 'test')).toBe(true);
  });

  it('renders via the set, returning null for empty or unknown values', () => {
    registerIconSet({ id: 'test', label: 'Test', names: ['a'], render: (n) => `icon:${n}` });
    expect(renderIcon('test:foo')).toBe('icon:foo');
    expect(renderIcon('unknown:foo')).toBeNull();
    expect(renderIcon(undefined)).toBeNull();
  });
});
