import { describe, it, expect } from 'vitest';
import { createECDH, createDecipheriv, createPublicKey, hkdfSync, verify } from 'node:crypto';

import {
  PUSH_MAX_KLARTEXT,
  neueVapidSchluessel,
  vapidKopf,
  verschluessele,
} from '../services/push/web-push-krypto.js';

/**
 * Web push without a third-party library (ADR 0576): RFC 8291 bit-exact against the test vector from
 * Appendix A, plus the counter-check as a device (decrypt) and a verifiable VAPID signature per
 * RFC 8292.
 */

const b = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'base64url');

// RFC 8291, Appendix A — verbatim (whitespace removed from the RFC text).
const RFC = {
  klartext: b('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
  asPrivate: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
  uaPublic:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: b('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'),
  salt: b('DGv6ra1nlYgDCS1FRnbzlw'),
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  // Header (86 bytes) and ciphertext are separate in the RFC; the bytes are concatenated.
  ergebnis: Buffer.concat([
    b(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
       mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8`),
    b(`8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs
       bI_0LpXMuGvnzQ`),
  ]),
};

/** What the device does (RFC 8291 §3.4): read the header, derive keys, decrypt, check the delimiter. */
function alsGeraet(nachricht: Buffer, uaPrivate: Buffer, auth: Buffer): Buffer {
  const salt = nachricht.subarray(0, 16);
  const idlen = nachricht[20]!;
  const asPublic = nachricht.subarray(21, 21 + idlen);
  const geheim = nachricht.subarray(21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const ikm = Buffer.from(
    hkdfSync(
      'sha256',
      ecdh.computeSecret(asPublic),
      auth,
      Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]),
      32
    )
  );
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  );
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(geheim.subarray(geheim.length - 16));
  const klar = Buffer.concat([d.update(geheim.subarray(0, geheim.length - 16)), d.final()]);
  expect(klar[klar.length - 1]).toBe(0x02);
  return klar.subarray(0, klar.length - 1);
}

describe('RFC 8291 — Verschlüsselung der Nachricht', () => {
  it('trifft den Testvektor aus Anhang A Byte für Byte', () => {
    const aus = verschluessele(
      RFC.klartext,
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      { salt: RFC.salt, asPrivate: RFC.asPrivate }
    );
    expect(aus.toString('base64url')).toBe(RFC.ergebnis.toString('base64url'));
  });

  it('ein Gerät entschlüsselt, was wir schicken — mit frischem Salz und Schlüssel je Nachricht', () => {
    const geraet = createECDH('prime256v1');
    geraet.generateKeys();
    const auth = Buffer.alloc(16, 7);
    const abo = {
      p256dh: geraet.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    };
    const text = Buffer.from(JSON.stringify({ titel: 'Erinnerung', text: 'Kaiser anrufen' }));
    const eins = verschluessele(text, abo);
    const zwei = verschluessele(text, abo);
    expect(eins.equals(zwei)).toBe(false);
    expect(eins.subarray(0, 16).equals(zwei.subarray(0, 16))).toBe(false);
    expect(alsGeraet(eins, geraet.getPrivateKey(), auth).toString()).toBe(text.toString());
    // The plaintext appears nowhere in what is sent.
    expect(eins.includes(Buffer.from('Kaiser'))).toBe(false);
  });

  it('weist zu große Nachrichten und kaputte Schlüssel ab', () => {
    const abo = { p256dh: RFC.uaPublic, auth: RFC.auth };
    expect(() => verschluessele(Buffer.alloc(PUSH_MAX_KLARTEXT + 1), abo)).toThrow(/too large/);
    expect(() => verschluessele(Buffer.from('x'), { ...abo, p256dh: 'AAAA' })).toThrow(/P-256/);
    expect(() => verschluessele(Buffer.from('x'), { ...abo, auth: 'AAAA' })).toThrow(/16 bytes/);
  });
});

describe('RFC 8292 — VAPID', () => {
  it('Kopf mit prüfbarer ES256-Signatur, aud = Ursprung, exp ≤ 24 h, sub wie übergeben', () => {
    const s = neueVapidSchluessel();
    expect(Buffer.from(s.oeffentlich, 'base64url')).toHaveLength(65);
    const jetzt = new Date('2026-12-03T10:00:00Z');
    const kopf = vapidKopf(
      'https://fcm.googleapis.com/fcm/send/abc:def',
      s,
      'mailto:betrieb@example.org',
      jetzt
    );
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(kopf)!;
    expect(m).not.toBeNull();
    expect(m[4]).toBe(s.oeffentlich);
    const ansprueche = JSON.parse(Buffer.from(m[2]!, 'base64url').toString());
    expect(ansprueche.aud).toBe('https://fcm.googleapis.com');
    expect(ansprueche.sub).toBe('mailto:betrieb@example.org');
    expect(ansprueche.exp - jetzt.getTime() / 1000).toBeLessThanOrEqual(24 * 3600);
    const pub = Buffer.from(s.oeffentlich, 'base64url');
    const key = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: pub.subarray(1, 33).toString('base64url'),
        y: pub.subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${m[1]}.${m[2]}`),
        { key, dsaEncoding: 'ieee-p1363' },
        Buffer.from(m[3]!, 'base64url')
      )
    ).toBe(true);
  });
});
