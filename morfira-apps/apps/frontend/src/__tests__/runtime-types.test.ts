import { describe, it, expect } from 'vitest';
import type { PageElement } from '@morfira/types';
import {
  findRuntimeType,
  resolveRuntimeElement,
  type RuntimeElementType,
} from '../features/elements/runtime-types.js';

const manifest: RuntimeElementType = {
  typeKey: 'status-badge',
  baseType: 'kpi',
  label: 'Status-Badge',
  category: 'visualization',
  defaultConfig: { label: 'Status', valueColumn: 'status', format: 'text' },
};

function el(overrides: Partial<PageElement> = {}): PageElement {
  return {
    id: 1,
    app_id: 1,
    page_id: 1,
    element_type: 'status-badge',
    ref_name: 'status_badge_1',
    config: {},
    data_source: null,
    sort_order: 0,
    is_active: true,
    ...overrides,
  } as PageElement;
}

describe('runtime element types — pure resolution (G7)', () => {
  it('maps a manifest element onto its base renderer with merged config (element wins)', () => {
    const resolved = resolveRuntimeElement(el({ config: { label: 'Eigener Titel' } }), manifest);
    expect(resolved).not.toBeNull();
    expect(resolved!.registration.type).toBe('kpi');
    expect(resolved!.element.element_type).toBe('kpi');
    expect(resolved!.element.config).toEqual({
      label: 'Eigener Titel', // Element-Config gewinnt
      valueColumn: 'status',
      format: 'text',
    });
  });

  it('returns null when the baseType is not a registered core renderer (no chaining)', () => {
    const resolved = resolveRuntimeElement(el(), { ...manifest, baseType: 'other-manifest-type' });
    expect(resolved).toBeNull();
  });

  it('findRuntimeType resolves by typeKey', () => {
    expect(findRuntimeType('status-badge', [manifest])).toBe(manifest);
    expect(findRuntimeType('unknown', [manifest])).toBeUndefined();
  });
});
