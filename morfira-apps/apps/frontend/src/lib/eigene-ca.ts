import { useEffect, useState } from 'react';

/** Where the TLS proxy serves the root certificate of the instance's own CA (Caddyfile, ADR 0425). */
export const WURZEL_DATEI = '/morfira-root.crt';
/** The page “Dieses Gerät einrichten” (set up this device; ADR 0585). */
export const EINRICHTEN_PFAD = '/geraet-einrichten';

/**
 * Does the instance have its own CA? Then the proxy serves the root certificate. The check is on the
 * content type: without a TLS proxy the SPA answers every path with its start page and 200, a
 * bare “ok” would mean nothing there. `null`: still open or not determinable.
 */
export async function hatEigeneCa(): Promise<boolean | null> {
  try {
    const r = await fetch(WURZEL_DATEI, { method: 'HEAD', cache: 'no-store' });
    return r.ok && (r.headers.get('content-type') ?? '').includes('x509');
  } catch {
    return null;
  }
}

/** `hatEigeneCa` as a hook, for hints and links: `false` while open. */
export function useEigeneCa(): boolean {
  const [ja, setJa] = useState(false);
  useEffect(() => {
    let aktiv = true;
    void hatEigeneCa().then((v) => {
      if (aktiv) setJa(v === true);
    });
    return () => {
      aktiv = false;
    };
  }, []);
  return ja;
}
