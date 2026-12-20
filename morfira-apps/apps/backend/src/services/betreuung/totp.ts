import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * **Second factor for interventions** (ADR 0518) — TOTP per RFC 6238
 * (HMAC-SHA1, 30 s, 6 digits), as every authenticator app speaks it.
 *
 * Built ourselves instead of as a library: it is twenty lines over `node:crypto`, checked against the
 * test vectors of the RFC — a dependency for so little would be more attack surface than benefit (and
 * would need the license check from `docs/LICENSES.md`).
 */

export const TOTP_SCHRITT_S = 30;
export const TOTP_STELLEN = 6;
/** How many time steps before and after “now” a code is valid — a clock may deviate by ±30 s. */
export const TOTP_SPIELRAUM = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 Base32 without padding — the form that authenticator apps expect. */
export function base32(bytes: Buffer): string {
  let bits = 0;
  let wert = 0;
  let aus = '';
  for (const b of bytes) {
    wert = (wert << 8) | b;
    bits += 8;
    while (bits >= 5) {
      aus += BASE32[(wert >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) aus += BASE32[(wert << (5 - bits)) & 31];
  return aus;
}

export function base32Lesen(text: string): Buffer {
  const sauber = text.toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let wert = 0;
  const aus: number[] = [];
  for (const z of sauber) {
    const i = BASE32.indexOf(z);
    if (i < 0) throw new Error('base32: invalid character');
    wert = (wert << 5) | i;
    bits += 5;
    if (bits >= 8) {
      aus.push((wert >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(aus);
}

/** A new secret: 20 bytes (160 bits, the length of the HMAC-SHA1 key in the RFC). */
export function neuesTotpGeheimnis(): string {
  return base32(randomBytes(20));
}

/** Pure: the code for a time step (RFC 4226 “dynamic truncation”). */
export function totpCode(geheimnis: Buffer, schritt: number, stellen = TOTP_STELLEN): string {
  const zaehler = Buffer.alloc(8);
  zaehler.writeBigUInt64BE(BigInt(schritt));
  const hmac = createHmac('sha1', geheimnis).update(zaehler).digest();
  const versatz = hmac[hmac.length - 1]! & 0x0f;
  const zahl =
    ((hmac[versatz]! & 0x7f) << 24) |
    (hmac[versatz + 1]! << 16) |
    (hmac[versatz + 2]! << 8) |
    hmac[versatz + 3]!;
  return String(zahl % 10 ** stellen).padStart(stellen, '0');
}

export function zeitschritt(jetztMs: number): number {
  return Math.floor(jetztMs / 1000 / TOTP_SCHRITT_S);
}

/**
 * Pure: does the code match a time step within the tolerance that is **newer** than the last one used?
 * Returns the step (to remember) or `null`. That way every code is valid exactly once.
 */
export function pruefeTotp(
  code: string,
  geheimnisBase32: string,
  jetztMs: number,
  letzterSchritt: number | null
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const geheimnis = base32Lesen(geheimnisBase32);
  const jetzt = zeitschritt(jetztMs);
  for (let d = -TOTP_SPIELRAUM; d <= TOTP_SPIELRAUM; d++) {
    const schritt = jetzt + d;
    if (letzterSchritt !== null && schritt <= letzterSchritt) continue;
    const soll = Buffer.from(totpCode(geheimnis, schritt));
    if (timingSafeEqual(soll, Buffer.from(code))) return schritt;
  }
  return null;
}

/** The address for the authenticator app (can be entered manually; a QR code is just its representation). */
export function otpauthAdresse(konto: string, geheimnisBase32: string): string {
  const label = encodeURIComponent(`Morfira:${konto.replace(/[:]/g, ' ').slice(0, 60)}`);
  return `otpauth://totp/${label}?secret=${geheimnisBase32}&issuer=Morfira&algorithm=SHA1&digits=${TOTP_STELLEN}&period=${TOTP_SCHRITT_S}`;
}
