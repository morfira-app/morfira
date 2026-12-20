import { describe, it, expect } from 'vitest';
import type { RuleCondition } from '@morfira/types';
import {
  evaluateCondition,
  evaluateConditions,
  matchesKeyCombo,
  type RuleEvalEnv,
} from '../ui-rule-eval.js';

function env(over: Partial<RuleEvalEnv> = {}): RuleEvalEnv {
  return {
    elements: { name: { value: 'hello' }, count: { value: 5 } },
    roles: ['user'],
    isAdmin: false,
    rowCounts: { table: 0, other: 3 },
    ...over,
  };
}

function cond(over: Partial<RuleCondition>): RuleCondition {
  return { sourceRef: 'name', operator: '==', value: '', ...over };
}

describe('evaluateCondition — existing operators still hold', () => {
  it('==/!=/contains/empty', () => {
    expect(evaluateCondition(cond({ operator: '==', value: 'hello' }), env())).toBe(true);
    expect(evaluateCondition(cond({ operator: '!=', value: 'x' }), env())).toBe(true);
    expect(evaluateCondition(cond({ operator: 'contains', value: 'ell' }), env())).toBe(true);
    expect(evaluateCondition(cond({ sourceRef: 'missing', operator: 'empty', value: '' }), env())).toBe(true);
  });
});

describe('evaluateCondition — new operators (R1)', () => {
  it('matches_regex matches and tolerates invalid patterns', () => {
    expect(evaluateCondition(cond({ operator: 'matches_regex', value: '^hel' }), env())).toBe(true);
    expect(evaluateCondition(cond({ operator: 'matches_regex', value: 'xyz$' }), env())).toBe(false);
    // Invalid regex → false, never throws.
    expect(evaluateCondition(cond({ operator: 'matches_regex', value: '(' }), env())).toBe(false);
  });

  it('role_is checks the role set and the admin shortcut', () => {
    expect(evaluateCondition(cond({ operator: 'role_is', value: 'user' }), env())).toBe(true);
    expect(evaluateCondition(cond({ operator: 'role_is', value: 'editor' }), env())).toBe(false);
    expect(evaluateCondition(cond({ operator: 'role_is', value: 'admin' }), env({ isAdmin: true }))).toBe(true);
  });

  it('row_count compares the loaded row count (0 = empty)', () => {
    expect(evaluateCondition(cond({ sourceRef: 'table', operator: 'row_count', value: 0 }), env())).toBe(true);
    expect(evaluateCondition(cond({ sourceRef: 'other', operator: 'row_count', value: 3 }), env())).toBe(true);
    expect(evaluateCondition(cond({ sourceRef: 'other', operator: 'row_count', value: 0 }), env())).toBe(false);
    // Unknown ref defaults to 0.
    expect(evaluateCondition(cond({ sourceRef: 'nope', operator: 'row_count', value: 0 }), env())).toBe(true);
  });
});

describe('evaluateCondition — $event refs (custom_event trigger)', () => {
  const withEvent = env({
    event: { name: 'order-created', source: 'btn', payload: { id: 42, customer: { city: 'Köln' } } },
  });

  it('resolves $event.name and $event.source', () => {
    expect(
      evaluateCondition(cond({ sourceRef: '$event.name', operator: '==', value: 'order-created' }), withEvent)
    ).toBe(true);
    expect(
      evaluateCondition(cond({ sourceRef: '$event.source', operator: '==', value: 'btn' }), withEvent)
    ).toBe(true);
  });

  it('resolves deep payload paths', () => {
    expect(
      evaluateCondition(cond({ sourceRef: '$event.payload.id', operator: '==', value: 42 }), withEvent)
    ).toBe(true);
    expect(
      evaluateCondition(
        cond({ sourceRef: '$event.payload.customer.city', operator: 'contains', value: 'Köln' }),
        withEvent
      )
    ).toBe(true);
  });

  it('missing event or path yields undefined → empty answers true', () => {
    expect(evaluateCondition(cond({ sourceRef: '$event.payload.id', operator: 'empty', value: '' }), env())).toBe(true);
    expect(
      evaluateCondition(cond({ sourceRef: '$event.payload.nope.deeper', operator: 'empty', value: '' }), withEvent)
    ).toBe(true);
  });

  it('element refs are untouched by the event context', () => {
    expect(evaluateCondition(cond({ operator: '==', value: 'hello' }), withEvent)).toBe(true);
  });
});

describe('evaluateConditions — AND/OR', () => {
  it('combines with the chosen logic', () => {
    const conds = [cond({ operator: '==', value: 'hello' }), cond({ sourceRef: 'count', operator: '>', value: 10 })];
    expect(evaluateConditions(conds, env(), 'AND')).toBe(false);
    expect(evaluateConditions(conds, env(), 'OR')).toBe(true);
    expect(evaluateConditions([], env(), 'AND')).toBe(true);
  });
});

describe('matchesKeyCombo', () => {
  const ev = (over: Partial<KeyboardEvent>): KeyboardEvent =>
    ({ key: 's', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...over }) as KeyboardEvent;

  it('matches ctrl+s and rejects mismatches', () => {
    expect(matchesKeyCombo(ev({ key: 's', ctrlKey: true }), 'ctrl+s')).toBe(true);
    expect(matchesKeyCombo(ev({ key: 's', metaKey: true }), 'ctrl+s')).toBe(true); // cmd === ctrl
    expect(matchesKeyCombo(ev({ key: 's' }), 'ctrl+s')).toBe(false); // no modifier
    expect(matchesKeyCombo(ev({ key: 'enter' }), 'enter')).toBe(true);
    expect(matchesKeyCombo(ev({ key: 'a', ctrlKey: true, shiftKey: true }), 'ctrl+shift+a')).toBe(true);
  });
});
