import {
  X509Certificate,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

/**
 * TEST MATERIAL — a self-signed certificate for the mail servers in the test process (ADR 0438).
 *
 * With OAuth2 a bearer token only goes out over TLS; the tests therefore need servers that speak TLS.
 * The certificate is **generated anew on every run**, in memory only, with `node:crypto`:
 * no key in the repo (which a scanner rightly reports and which someone could use elsewhere),
 * no new dependency and no `openssl` on the CI machine. Node can generate and sign keys,
 * but cannot build X.509 — hence the small DER toolkit here (EC P-256, ECDSA with
 * SHA-256, SAN `localhost` + `127.0.0.1`, valid for one day).
 *
 * `vertraueTestZertifikat()` adds it to the process's default trust list
 * (`tls.setDefaultCACertificates`, Node ≥ 22.19) — so `nodemailer` and `imapflow` check the
 * certificate as in production, without the production code getting a test switch.
 */

function laenge(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, inhalt: Buffer): Buffer =>
  Buffer.concat([Buffer.from([tag]), laenge(inhalt.length), inhalt]);
const seq = (...teile: Buffer[]): Buffer => tlv(0x30, Buffer.concat(teile));
const set = (...teile: Buffer[]): Buffer => tlv(0x31, Buffer.concat(teile));

function oid(punkte: string): Buffer {
  const [a = 0, b = 0, ...rest] = punkte.split('.').map(Number);
  const bytes = [40 * a + b];
  for (const n of rest) {
    const teil: number[] = [n & 0x7f];
    for (let x = n >> 7; x > 0; x >>= 7) teil.unshift((x & 0x7f) | 0x80);
    bytes.push(...teil);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function utcZeit(d: Date): Buffer {
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(t, 'ascii'));
}

const name = (cn: string): Buffer =>
  seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn, 'utf8')))));

const INHABER = 'localhost (Morfira TEST, nicht vertrauen)';

function erzeuge(): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const sigAlg = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const jetzt = Date.now();
  const serial = randomBytes(8);
  // Positive **and** in shortest form: DER requires that an integer not begin with a 0x00
  // that is followed by a byte below 0x80. With `& 0x7f` alone the first byte was 0x00 in 2 of 256 runs —
  // and in every second of those OpenSSL rejected the certificate with "illegal padding" (≈ 1 in 256
  // runs red, `mail-oauth2-smtp.test.ts`). 0x40…0x7f is never zero and never negative.
  serial[0] = ((serial[0] ?? 0) & 0x3f) | 0x40;
  const san = seq(
    oid('2.5.29.17'),
    tlv(
      0x04,
      seq(tlv(0x82, Buffer.from('localhost', 'ascii')), tlv(0x87, Buffer.from([127, 0, 0, 1])))
    )
  );
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), // Version 3
    tlv(0x02, serial),
    sigAlg,
    // Self-signed: issuer = subject, otherwise the check does not find the anchor.
    name(INHABER),
    seq(utcZeit(new Date(jetzt - 60_000)), utcZeit(new Date(jetzt + 24 * 3600_000))),
    name(INHABER),
    spki,
    tlv(0xa3, seq(san))
  );
  const signatur = sign('sha256', tbs, privateKey);
  const der = seq(tbs, sigAlg, tlv(0x03, Buffer.concat([Buffer.from([0]), signatur])));
  const cert = `-----BEGIN CERTIFICATE-----\n${der
    .toString('base64')
    .replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
  // Self-check: A broken DER would otherwise only show up as an incomprehensible TLS error.
  new X509Certificate(cert);
  const key = createPrivateKey(privateKey.export({ type: 'pkcs8', format: 'pem' })).export({
    type: 'pkcs8',
    format: 'pem',
  }) as string;
  return { key, cert };
}

/** Key and certificate of the test server (PEM), once per process. */
export const TEST_TLS = erzeuge();

// ── A chain of its own CA and a server certificate (ADR 0584) ─────────────────────────────────

function alsPem(der: Buffer): string {
  return `-----BEGIN CERTIFICATE-----\n${der
    .toString('base64')
    .replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
}

function seriennummer(): Buffer {
  const serial = randomBytes(8);
  serial[0] = ((serial[0] ?? 0) & 0x3f) | 0x40; // positive and in shortest form, see above
  return serial;
}

function baue(o: {
  inhaber: string;
  aussteller: string;
  spki: Buffer;
  signierer: KeyObject;
  ca: boolean;
  gueltigBis: Date;
}): string {
  const sigAlg = seq(oid('1.2.840.10045.4.3.2'));
  const erweiterungen = o.ca
    ? // basicConstraints, critical: CA:TRUE — otherwise the root is no good as an anchor.
      seq(
        oid('2.5.29.19'),
        tlv(0x01, Buffer.from([0xff])),
        tlv(0x04, seq(tlv(0x01, Buffer.from([0xff]))))
      )
    : seq(
        oid('2.5.29.17'),
        tlv(
          0x04,
          seq(tlv(0x82, Buffer.from('localhost', 'ascii')), tlv(0x87, Buffer.from([127, 0, 0, 1])))
        )
      );
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, seriennummer()),
    sigAlg,
    name(o.aussteller),
    seq(utcZeit(new Date(Date.now() - 60_000)), utcZeit(o.gueltigBis)),
    name(o.inhaber),
    o.spki,
    tlv(0xa3, seq(erweiterungen))
  );
  const signatur = sign('sha256', tbs, o.signierer);
  const pem = alsPem(seq(tbs, sigAlg, tlv(0x03, Buffer.concat([Buffer.from([0]), signatur]))));
  new X509Certificate(pem);
  return pem;
}

/**
 * TEST MATERIAL: a CA of its own (root with CA:TRUE) and a server certificate issued by it
 * for `127.0.0.1`. This is what the chain of a LAN instance looks like, only without an intermediate certificate. Each call
 * generates a **new** CA, so two calls yield two roots that do not match each other.
 */
export function erzeugeTestKette(o: { wurzelGueltigBis?: Date } = {}): {
  wurzel: string;
  key: string;
  cert: string;
} {
  const ca = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const server = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const wurzelName = `Morfira TEST Root ${randomBytes(3).toString('hex')} (nicht vertrauen)`;
  const wurzel = baue({
    inhaber: wurzelName,
    aussteller: wurzelName,
    spki: ca.publicKey.export({ type: 'spki', format: 'der' }),
    signierer: ca.privateKey,
    ca: true,
    gueltigBis: o.wurzelGueltigBis ?? new Date(Date.now() + 3 * 365 * 24 * 3600_000),
  });
  const cert = baue({
    inhaber: '127.0.0.1 (Morfira TEST, nicht vertrauen)',
    aussteller: wurzelName,
    spki: server.publicKey.export({ type: 'spki', format: 'der' }),
    signierer: ca.privateKey,
    ca: false,
    gueltigBis: new Date(Date.now() + 24 * 3600_000),
  });
  const key = server.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  return { wurzel, key, cert };
}

let vorher: string[] | null = null;

/** Additionally trust the test certificate; `zurueck()` restores the list. */
export function vertraueTestZertifikat(): { zurueck: () => void } {
  if (vorher === null) vorher = getCACertificates('default');
  setDefaultCACertificates([...vorher, TEST_TLS.cert]);
  return {
    zurueck: () => {
      if (vorher !== null) setDefaultCACertificates(vorher);
      vorher = null;
    },
  };
}
