/**
 * The Leitweg-ID (KoSIT, format specification 2.0.2 of 2021-07-28) — the address of a public
 * contracting authority in `BT-10` (ADR 0327).
 *
 * **Why the step checks it itself:** KoSIT only requires that `BT-10` is set (BR-DE-15); a
 * mistyped Leitweg-ID is a valid XRechnung. It is only rejected by the recipient's portal
 * (OZG-RE of the federal government, portals of the states), i.e. after sending and after locking
 * ("Festschreiben") — then only a credit note helps. The check digit exists exactly for this typo.
 *
 * Structure: coarse addressing (2, 3, 5, 8, 9 or 12 digits: country, administrative district, county,
 * municipality), optional `-` fine addressing (up to 30 letters/digits, upper/lower case equal), `-` two
 * check digits per ISO/IEC 7064 MOD 97-10 over coarse and fine addressing without hyphens.
 */

const LEITWEG_ID = /^(\d{2}|\d{3}|\d{5}|\d{8}|\d{9}|\d{12})(?:-([A-Za-z0-9]{1,30}))?-(\d{2})$/;

/** The code of the first two digits: 01–16 the states, 99 the federal government. */
export function leitwegRegion(id: string): 'bund' | 'land' | null {
  const match = LEITWEG_ID.exec(id.trim());
  if (!match) return null;
  const region = Number(match[1]!.slice(0, 2));
  if (region === 99) return 'bund';
  return region >= 1 && region <= 16 ? 'land' : null;
}

/** Does the value look like a Leitweg-ID? A purchase order reference like `2026-04-17` does not. */
export function looksLikeLeitwegId(value: string): boolean {
  return leitwegRegion(value) !== null;
}

/** Is the check digit correct? Letters count A = 10 … Z = 35, valid is remainder 1 (as with the IBAN). */
export function hasValidLeitwegCheckDigits(value: string): boolean {
  const match = LEITWEG_ID.exec(value.trim());
  if (!match) return false;
  const digits = `${match[1]}${match[2] ?? ''}${match[3]}`
    .toUpperCase()
    .replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n;
}
