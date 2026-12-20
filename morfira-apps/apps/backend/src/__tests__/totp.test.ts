import { describe, it, expect } from 'vitest';

import {
  base32,
  base32Lesen,
  neuesTotpGeheimnis,
  otpauthAdresse,
  pruefeTotp,
  totpCode,
  zeitschritt,
} from '../services/betreuung/totp.js';

/**
 * Guard for ADR 0518 (F10): TOTP per RFC 6238 — checked against the RFC's test vectors (appendix B,
 * SHA-1, secret “12345678901234567890”, 8 digits), plus: every code is valid exactly once, ±30 s clock.
 */

const RFC_GEHEIMNIS = Buffer.from('12345678901234567890', 'ascii');

describe('TOTP (RFC 6238)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('T=%i → %s', (sekunden, soll) => {
    expect(totpCode(RFC_GEHEIMNIS, Math.floor(sekunden / 30), 8)).toBe(soll);
  });

  it('round-trips base32 the way authenticator apps read it', () => {
    expect(base32(RFC_GEHEIMNIS)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Lesen('gezdgnbvgy3tqojqgezdgnbvgy3tqojq').equals(RFC_GEHEIMNIS)).toBe(true);
    expect(neuesTotpGeheimnis()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('accepts a code once, within ±30 s, and never an older step', () => {
    const g = base32(RFC_GEHEIMNIS);
    const jetzt = 1_234_567_890_000;
    const code = totpCode(RFC_GEHEIMNIS, zeitschritt(jetzt));
    const schritt = pruefeTotp(code, g, jetzt, null);
    expect(schritt).toBe(zeitschritt(jetzt));
    expect(pruefeTotp(code, g, jetzt, schritt)).toBeNull(); // the same code a second time
    expect(pruefeTotp(code, g, jetzt + 30_000, null)).toBe(schritt); // clock one step ahead
    expect(pruefeTotp(code, g, jetzt + 90_000, null)).toBeNull(); // too old
    expect(pruefeTotp('12345', g, jetzt, null)).toBeNull();
    expect(pruefeTotp('abcdef', g, jetzt, null)).toBeNull();
  });

  it('builds an otpauth address without a colon from the name', () => {
    expect(otpauthAdresse('Systemhaus: Muster', 'ABC')).toBe(
      'otpauth://totp/Morfira%3ASystemhaus%20%20Muster?secret=ABC&issuer=Morfira&algorithm=SHA1&digits=6&period=30'
    );
  });
});
