import { isIP } from 'node:net';
import tls from 'node:tls';

import type { ZertifikatInfo } from '../betriebs-check/bewertungen-phase2.js';

/**
 * Read the certificate of the instance's own public address (ADR 0378, E11) — via the same path that
 * the browser takes: TLS to the `https://` origin from `CORS_ORIGIN`. Caddy renews it itself; whether it
 * does so, nobody could see until now, and the internal CA issues certificates for only 12 hours.
 *
 * The trust chain is **not** verified (`rejectUnauthorized: false`): the internal CA is not installed on the
 * server, and this is about the remaining lifetime. Whether Node trusts the issuer is
 * reported (`vertraut`). With an IP no server name is sent (SNI knows no IPs) — Caddy then
 * presents the right one via `default_sni`.
 */
export function leseZertifikat(origin: string, timeoutMs = 4_000): Promise<ZertifikatInfo> {
  const url = new URL(origin);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = url.port ? Number(url.port) : 443;
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port,
      ...(isIP(host) ? {} : { servername: host }),
      rejectUnauthorized: false,
    });
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error(`no TLS answer from ${url.host} after ${timeoutMs} ms`));
    });
    socket.once('error', (err) => reject(err));
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      const gueltigAb = new Date(cert.valid_from);
      const gueltigBis = new Date(cert.valid_to);
      if (
        !cert.valid_to ||
        Number.isNaN(gueltigBis.getTime()) ||
        Number.isNaN(gueltigAb.getTime())
      ) {
        reject(new Error(`${url.host} presented no readable certificate`));
        return;
      }
      const cn = cert.issuer?.CN;
      resolve({
        gueltigAb,
        gueltigBis,
        aussteller: typeof cn === 'string' ? cn : Array.isArray(cn) ? (cn[0] ?? null) : null,
        vertraut: socket.authorized,
      });
    });
  });
}
