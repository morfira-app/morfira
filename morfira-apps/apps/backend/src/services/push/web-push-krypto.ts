import {
  createECDH,
  createCipheriv,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

/**
 * Web push without a third-party library (ADR 0576, spike V6): encryption per **RFC 8291** (`aes128gcm`)
 * and sign-in per **RFC 8292** (VAPID) with `node:crypto`. The usual library `web-push` is
 * under MPL-2.0; the license rule names only MIT/ISC/Apache/BSD. Both RFCs are short, and the
 * test vector from RFC 8291 appendix A checks the encryption bit-exactly (`web-push-krypto.test.ts`).
 *
 * The message is **end-to-end encrypted**: only the device (it generated the key
 * on subscribing) and we know the key. The browser vendor's push service sees size, time,
 * headers and the device (endpoint), not the content.
 */

const b64url = (b: Buffer | Uint8Array): string => Buffer.from(b).toString('base64url');
const vonB64url = (s: string): Buffer => Buffer.from(s, 'base64url');

/** Record size in the header. A message is a single record (at most 4096 bytes). */
const RECORD_SIZE = 4096;
/** What fits into the plaintext field: 4096 − 16 (tag) − 1 (delimiter) − 86 (header) … generously below. */
export const PUSH_MAX_KLARTEXT = 3800;

export interface Abo {
  endpoint: string;
  /** Public key of the device (P-256, uncompressed, 65 bytes), base64url. */
  p256dh: string;
  /** Secret of the device (16 bytes), base64url. */
  auth: string;
}

/**
 * RFC 8291 §3/§4: encrypts `klartext` (plaintext) for a subscription. `test` fixes salt and sender key
 * (for the test vector only); otherwise both are new and random per message.
 */
export function verschluessele(
  klartext: Buffer,
  abo: Pick<Abo, 'p256dh' | 'auth'>,
  test?: { salt: Buffer; asPrivate: Buffer }
): Buffer {
  if (klartext.length > PUSH_MAX_KLARTEXT) {
    throw new Error(`Push message too large (${klartext.length} > ${PUSH_MAX_KLARTEXT} bytes)`);
  }
  const uaPublic = vonB64url(abo.p256dh);
  const authSecret = vonB64url(abo.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04)
    throw new Error('p256dh is not a P-256 point');
  if (authSecret.length !== 16) throw new Error('auth must be 16 bytes long');

  const ecdh = createECDH('prime256v1');
  if (test) ecdh.setPrivateKey(test.asPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0x00 || ua_public || as_public, 32)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
  const salt = test?.salt ?? randomBytes(16);
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  );

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // One record, hence the last: delimiter 0x02, no padding.
  const geheim = Buffer.concat([
    cipher.update(Buffer.concat([klartext, Buffer.from([0x02])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, geheim]);
}

export interface VapidSchluessel {
  /** Public key, uncompressed (65 bytes), base64url — as `pushManager.subscribe` wants it. */
  oeffentlich: string;
  /** Private key as JWK `d` (32 bytes), base64url. Stored only encrypted in the database. */
  privat: string;
}

export function neueVapidSchluessel(): VapidSchluessel {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const oeffentlich = Buffer.concat([
    Buffer.from([0x04]),
    vonB64url(jwk.x as string),
    vonB64url(jwk.y as string),
  ]);
  return { oeffentlich: b64url(oeffentlich), privat: jwk.d as string };
}

/**
 * RFC 8292: the header `Authorization: vapid t=<JWT>, k=<public key>`. `aud` is the
 * origin of the push service, `exp` at most 24 h; `sub` is a contact address of the operator —
 * the vendor reads it (spike V6: metadata).
 */
export function vapidKopf(
  endpoint: string,
  schluessel: VapidSchluessel,
  sub: string,
  jetzt: Date = new Date()
): string {
  const oeffentlich = vonB64url(schluessel.oeffentlich);
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: schluessel.privat,
      x: b64url(oeffentlich.subarray(1, 33)),
      y: b64url(oeffentlich.subarray(33, 65)),
    },
    format: 'jwk',
  });
  const kopf = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const ansprueche = b64url(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(jetzt.getTime() / 1000) + 12 * 3600,
        sub,
      })
    )
  );
  const zuSignieren = `${kopf}.${ansprueche}`;
  const signatur = sign('sha256', Buffer.from(zuSignieren), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${zuSignieren}.${b64url(signatur)}, k=${schluessel.oeffentlich}`;
}
