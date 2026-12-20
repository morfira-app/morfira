import { useEffect, useState } from 'react';
import { api } from '../../../lib/api-client.js';

/**
 * Fetches an image through the server and returns an object URL (ADR 0118).
 *
 * Two rules of the suite meet here. First: the CSP allows images only from `self`, `data:` and
 * `blob:` — a poster from `image.tmdb.org` is blocked by the browser. Second: protected bytes are
 * fetched rather than linked; an `<img src>` cannot send an `Authorization` header. Both rules lead
 * to the same solution — the server fetches, the browser shows a blob.
 *
 * The object URL is **released** on change and on unmount. Without that, every image shown holds
 * its memory for as long as the page is open.
 */
export interface ProxiedImage {
  /** Object URL for `<img src>`; `null` while loading. */
  src: string | null;
  laedt: boolean;
  fehler: boolean;
}

export function useProxiedImage(
  appId: number,
  connectorId: number | undefined,
  pfad: string
): ProxiedImage {
  const [src, setSrc] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState(false);

  useEffect(() => {
    if (!connectorId || !pfad.trim()) {
      setSrc(null);
      setFehler(false);
      return;
    }
    let verworfen = false;
    let adresse: string | null = null;
    setLaedt(true);
    setFehler(false);

    void api
      .getBlob(`/api/apps/${appId}/images/${connectorId}?path=${encodeURIComponent(pfad)}`)
      .then((blob) => {
        if (verworfen) return;
        adresse = URL.createObjectURL(blob);
        setSrc(adresse);
      })
      .catch(() => {
        if (!verworfen) setFehler(true);
      })
      .finally(() => {
        if (!verworfen) setLaedt(false);
      });

    return () => {
      verworfen = true;
      if (adresse) URL.revokeObjectURL(adresse);
    };
  }, [appId, connectorId, pfad]);

  return { src, laedt, fehler };
}
