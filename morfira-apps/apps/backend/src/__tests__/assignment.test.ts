import { describe, it, expect } from 'vitest';
import { canActOnStep, type ActingUser } from '../services/workflows/assignment.js';

const user = (o: Partial<ActingUser> = {}): ActingUser => ({
  username: 'alice',
  roles: ['editor', 'approvers'],
  isAdmin: false,
  ...o,
});

describe('canActOnStep', () => {
  it('admin may always act, even on a foreign assignment', () => {
    expect(canActOnStep({ kind: 'user', value: 'bob' }, user({ isAdmin: true }))).toBe(true);
  });

  it('no assignment → anyone may act', () => {
    expect(canActOnStep(undefined, user())).toBe(true);
    expect(canActOnStep(null, user())).toBe(true);
  });

  it('user assignment matches the login name', () => {
    expect(canActOnStep({ kind: 'user', value: 'alice' }, user())).toBe(true);
    expect(canActOnStep({ kind: 'user', value: 'bob' }, user())).toBe(false);
  });

  it('group assignment matches one of the user roles/groups', () => {
    expect(canActOnStep({ kind: 'group', value: 'approvers' }, user())).toBe(true);
    expect(canActOnStep({ kind: 'group', value: 'managers' }, user())).toBe(false);
  });
});
