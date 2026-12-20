/**
 * A random password for account administration (ADR 0280) — the initial password of a new
 * account or the password after a reset. The owner has to change it at the next login
 * anyway; it just must not be guessable while it applies.
 *
 * **`crypto.getRandomValues` is not tied to a secure context** (rule 30a) — unlike
 * `crypto.randomUUID()` the function exists even on the internal network via `http://<IP>`. If Web Crypto is
 * missing entirely anyway, the helper returns `null` instead of a password from `Math.random()`: a
 * predictable password that looks like a secure one would be worse than none. The
 * UI then hides the generate button, and the admin types it themselves.
 */

/** Without easily confused characters (0/O, 1/l/I) — the password is often copied by hand. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** 16 characters from 57 ≈ 93 bits — far above the policy (ten characters) and easy to copy by hand. */
export const GENERATED_PASSWORD_LENGTH = 16;

/** Is there a cryptographic source of randomness? Controls whether the generate button appears. */
export function canGeneratePassword(): boolean {
  const c = globalThis.crypto as Crypto | undefined;
  return typeof c?.getRandomValues === 'function';
}

/**
 * A random password of length `length` — or `null` if there is no cryptographic
 * source of randomness. Uniformly distributed over the alphabet: bytes above the largest multiple
 * of the alphabet size are discarded, otherwise the first characters would occur more often.
 */
export function generatePassword(length: number = GENERATED_PASSWORD_LENGTH): string | null {
  if (!canGeneratePassword()) return null;
  const limit = 256 - (256 % ALPHABET.length);
  let out = '';
  while (out.length < length) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length * 2));
    for (const b of bytes) {
      if (b >= limit) continue;
      out += ALPHABET[b % ALPHABET.length];
      if (out.length === length) break;
    }
  }
  return out;
}
