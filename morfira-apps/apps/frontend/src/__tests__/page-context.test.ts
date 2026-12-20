// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createPageContextState } from '../features/page-context/page-context-state.js';
import type { ContextTree } from '@morfira/types';

const baseContext: ContextTree = {
  sys: {
    LOCALE: 'de',
    CURRENT_DATE: '2026-06-04',
    CURRENT_TIME: '12:00:00',
    CURRENT_DATETIME: '2026-06-04T12:00:00.000Z',
    CURRENT_YEAR: '2026',
    CURRENT_MONTH: '06',
    CURRENT_DAY: '04',
    CURRENT_TIMESTAMP: 1749038400000,
    TODAY: '2026-06-04', NOW: '2026-06-04T12:00:00.000Z', USER: 'admin',
  },
  user: {
    USERNAME: 'admin',
    DISPLAY_NAME: 'Admin User',
    USER_ID: 1,
    DOMAIN: 'morfira',
    ROLES: ['admin'],
    IS_ADMIN: true,
    IS_SUPERADMIN: false,
  },
  app: { APP_ID: 1, APP_NAME: 'Test App' },
  page: { PAGE_ID: 42, PAGE_NAME: 'Test Page', PAGE_SLUG: 'test', elements: {} },
  params: { STATUS: 'active' },
  flow: {},
};

describe('createPageContextState', () => {
  it('register() adds element value to tree', () => {
    const state = createPageContextState(baseContext);
    state.register('picker', { value: '2026-01-01', _type: 'date' });

    expect(state.getTree().page.elements['picker']?.value).toBe('2026-01-01');
  });

  it('register() notifies subscribers for that refName', () => {
    const state = createPageContextState(baseContext);
    const cb = vi.fn();
    state.subscribe('picker', cb);

    state.register('picker', { value: '2026-03-15', _type: 'date' });

    expect(cb).toHaveBeenCalledOnce();
    expect(cb).toHaveBeenCalledWith({ value: '2026-03-15', _type: 'date' });
  });

  it('register() does not notify subscribers for other refNames', () => {
    const state = createPageContextState(baseContext);
    const cb = vi.fn();
    state.subscribe('other', cb);

    state.register('picker', { value: '2026-01-01', _type: 'date' });

    expect(cb).not.toHaveBeenCalled();
  });

  it('subscribe() returns unsubscribe function that stops notifications', () => {
    const state = createPageContextState(baseContext);
    const cb = vi.fn();
    const unsub = state.subscribe('picker', cb);

    unsub();
    state.register('picker', { value: '2026-01-01', _type: 'date' });

    expect(cb).not.toHaveBeenCalled();
  });

  it('resolve() replaces page.elements token with current value', () => {
    const state = createPageContextState(baseContext);
    state.register('dropdown', { value: 'active', _type: 'select' });

    expect(state.resolve('Status: ${page.elements.dropdown.value}')).toBe('Status: active');
  });

  it('resolve() replaces sys tokens', () => {
    const state = createPageContextState(baseContext);
    expect(state.resolve('Datum: ${sys.CURRENT_DATE}')).toBe('Datum: 2026-06-04');
  });

  it('resolve() replaces user tokens', () => {
    const state = createPageContextState(baseContext);
    expect(state.resolve('Nutzer: ${user.USERNAME}')).toBe('Nutzer: admin');
  });

  it('resolve() replaces params tokens', () => {
    const state = createPageContextState(baseContext);
    expect(state.resolve('Filter: ${params.STATUS}')).toBe('Filter: active');
  });

  it('resolve() keeps unresolved tokens intact', () => {
    const state = createPageContextState(baseContext);
    expect(state.resolve('${nonexistent.VALUE}')).toBe('${nonexistent.VALUE}');
  });

  it('unregister() removes element from tree', () => {
    const state = createPageContextState(baseContext);
    state.register('picker', { value: '2026-01-01', _type: 'date' });
    state.unregister('picker');

    expect(state.getTree().page.elements['picker']).toBeUndefined();
  });

  it('unregister() removes all subscribers so they are not called on re-register', () => {
    const state = createPageContextState(baseContext);
    const cb = vi.fn();
    state.subscribe('picker', cb);
    state.unregister('picker');

    state.register('picker', { value: 'new', _type: 'text' });

    expect(cb).not.toHaveBeenCalled();
  });

  it('does not mutate the initialContext passed in', () => {
    const state = createPageContextState(baseContext);
    state.register('picker', { value: 'test', _type: 'text' });

    expect(baseContext.page.elements['picker']).toBeUndefined();
  });
});
