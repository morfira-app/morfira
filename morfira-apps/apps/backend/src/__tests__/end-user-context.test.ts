import { describe, it, expect } from 'vitest';

import { endUserHeaders, getEndUser, runWithEndUser } from '../services/ai/end-user-context.js';

/**
 * Identity pass-through apps → Core (ADR-018 on the Core side). Core decides fail-closed:
 * without a passed identity, only public knowledge. These tests ensure that apps assert the
 * identity exactly when a user is really signed in.
 */
describe('end-user context', () => {
  it('stellt die Identität im gesamten Aufrufbaum bereit', async () => {
    expect(getEndUser()).toBeUndefined();

    const seen = await runWithEndUser({ username: 'alice', groups: ['hr'] }, async () => {
      // Deeply nested and asynchronous — exactly the route → runChat → provider path.
      const nested = await Promise.resolve().then(() => getEndUser());
      return nested;
    });

    expect(seen).toEqual({ username: 'alice', groups: ['hr'] });
    expect(getEndUser()).toBeUndefined(); // empty again after the request
  });

  it('isoliert gleichzeitige Requests voneinander', async () => {
    const [a, b] = await Promise.all([
      runWithEndUser({ username: 'alice', groups: [] }, async () => {
        await new Promise((r) => setTimeout(r, 5));
        return getEndUser()?.username;
      }),
      runWithEndUser({ username: 'bob', groups: [] }, async () => getEndUser()?.username),
    ]);
    expect(a).toBe('alice');
    expect(b).toBe('bob');
  });

  it('sendet Nutzer und Gruppen als Header', () => {
    const headers = runWithEndUser({ username: 'alice', groups: ['hr', 'finance'] }, () =>
      endUserHeaders()
    );
    expect(headers).toEqual({ 'X-End-User': 'alice', 'X-End-User-Groups': 'hr,finance' });
  });

  it('lässt die Gruppen weg, wenn es keine gibt', () => {
    const headers = runWithEndUser({ username: 'alice', groups: [] }, () => endUserHeaders());
    expect(headers).toEqual({ 'X-End-User': 'alice' });
  });

  it('sends the language of the person, so Core answers in it (AP9, Core ADR-112)', () => {
    const headers = runWithEndUser({ username: 'alice', groups: [], language: 'en-GB' }, () =>
      endUserHeaders()
    );
    expect(headers).toEqual({ 'X-End-User': 'alice', 'X-End-User-Language': 'en' });
    // No language known, or not a language code: no header — Core falls back to Accept-Language.
    expect(
      runWithEndUser({ username: 'alice', groups: [], language: 'x' }, () => endUserHeaders())
    ).toEqual({ 'X-End-User': 'alice' });
  });

  it('behauptet ohne angemeldeten Nutzer keine Identität', () => {
    // Important: no header instead of an empty header — otherwise a background run would pose as an
    // anonymous user, and Core could not tell it from a real one.
    expect(endUserHeaders()).toEqual({});
  });
});
