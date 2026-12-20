// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';

import { passwordProblem } from '../password-rules.js';
import { canGeneratePassword, generatePassword } from '../../../lib/password-generator.js';

/**
 * The pre-check in the browser mirrors the server's policy (ADR 0280) — length, not the
 * sign-in name, not the previous password —, and the generator prefers returning nothing to returning something
 * predictable when there is no cryptographic random source (rule 30a).
 */

describe('passwordProblem', () => {
  const base = { username: 'meister', next: 'ein langer Satz', repeat: 'ein langer Satz' };

  it('lässt ein gültiges Passwort durch', () => {
    expect(passwordProblem(base)).toBeNull();
  });

  it('meldet zu kurz, gleich Anmeldename, gleich bisher und abweichende Wiederholung', () => {
    expect(passwordProblem({ ...base, next: 'kurz', repeat: 'kurz' })).toBe(
      'auth.passwordRules.tooShort'
    );
    expect(passwordProblem({ username: 'meister.mueller', next: 'Meister.Mueller' })).toBe(
      'auth.passwordRules.sameAsUsername'
    );
    expect(passwordProblem({ ...base, current: 'ein langer Satz' })).toBe(
      'auth.passwordRules.sameAsCurrent'
    );
    expect(passwordProblem({ ...base, repeat: 'ein anderer Satz' })).toBe(
      'auth.passwordRules.mismatch'
    );
  });
});

describe('generatePassword', () => {
  const realCrypto = globalThis.crypto;
  afterEach(() => {
    Object.defineProperty(globalThis, 'crypto', { value: realCrypto, configurable: true });
  });

  it('erzeugt 16 Zeichen ohne verwechselbare Zeichen', () => {
    const pw = generatePassword();
    expect(pw).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    expect(generatePassword()).not.toBe(pw);
  });

  it('liefert ohne Web-Crypto null statt eines Math.random-Passworts', () => {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    expect(canGeneratePassword()).toBe(false);
    expect(generatePassword()).toBeNull();
  });
});
