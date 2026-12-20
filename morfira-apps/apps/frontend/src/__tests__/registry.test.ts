import { describe, it, expect } from 'vitest';
import { getElement, getAllElements } from '../features/elements/registry.js';

describe('Element Registry', () => {
  it('contains all required element types', () => {
    const types = getAllElements().map((r) => r.type);
    expect(types).toContain('text');
    expect(types).toContain('kpi');
    expect(types).toContain('table');
    expect(types).toContain('chart');
    expect(types).toContain('button');
    expect(types).toContain('datepicker');
    expect(types).toContain('dropdown');
    expect(types).toContain('multiselect');
    expect(types).toContain('computed');
    expect(types).toContain('container');
  });

  it('returns correct registration for known type', () => {
    const reg = getElement('table');
    expect(reg).toBeDefined();
    expect(reg?.type).toBe('table');
    expect(reg?.category).toBe('data');
    expect(reg?.label).toBe('Tabelle');
    expect(reg?.configScope).toBe('element.table');
  });

  it('returns undefined for unknown type', () => {
    expect(getElement('this_type_does_not_exist')).toBeUndefined();
  });

  it('each registration has required fields', () => {
    for (const reg of getAllElements()) {
      expect(reg.type, `${reg.type}: type`).toBeTruthy();
      expect(reg.label, `${reg.type}: label`).toBeTruthy();
      expect(reg.category, `${reg.type}: category`).toMatch(
        /^(data|input|visualization|action|layout|workflow)$/
      );
      expect(reg.defaultConfig, `${reg.type}: defaultConfig`).toBeDefined();
      expect(reg.configScope, `${reg.type}: configScope`).toBeTruthy();
      expect(reg.component, `${reg.type}: component`).toBeDefined();
    }
  });

  it('input elements are in the input category', () => {
    for (const type of ['datepicker', 'dropdown', 'multiselect']) {
      expect(getElement(type)?.category).toBe('input');
    }
  });

  it('visualization elements are in the correct category', () => {
    expect(getElement('kpi')?.category).toBe('visualization');
    expect(getElement('chart')?.category).toBe('visualization');
  });

  it('workflow-context elements are grouped under the workflow category', () => {
    expect(getElement('workflow-status')?.category).toBe('workflow');
    expect(getElement('workflow-trigger')?.category).toBe('workflow');
    expect(getElement('approval-inbox')?.category).toBe('workflow');
  });

  it('new phase 5 element types are registered correctly', () => {
    expect(getElement('computed')?.category).toBe('data');
    expect(getElement('computed')?.configScope).toBe('element.computed');
    expect(getElement('container')?.category).toBe('layout');
    expect(getElement('container')?.configScope).toBe('element.container');
  });

  it('form/filter element is registered as an input grouping', () => {
    const reg = getElement('form');
    expect(reg).toBeDefined();
    expect(reg?.category).toBe('input');
    expect(reg?.configScope).toBe('element.form');
    // children list is the same ID-based mechanism the container uses
    expect((reg?.defaultConfig as { children?: unknown[] }).children).toEqual([]);
  });
});
