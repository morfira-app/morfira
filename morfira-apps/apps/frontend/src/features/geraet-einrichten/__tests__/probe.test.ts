import { describe, it, expect, vi, afterEach } from 'vitest';

import { leseNummer, pruefAdresse, vertrauensProbe } from '../probe.js';

/**
 * The trust probe via the check port (ADR 0587). The promise: only a number as plain text is a
 * check port (the SPA start page is not one), only a 204 is "passed", every error while querying
 * is "failed" and never "passed".
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function antworten(pruefport: Response | Error, pruefung: Response | Error | 'haengt') {
  const aufrufe: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      aufrufe.push({ url, init });
      const r = url === '/morfira-pruefport' ? pruefport : pruefung;
      if (r === 'haengt') {
        return new Promise((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
        );
      }
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    })
  );
  return aufrufe;
}
const text = (t: string, typ = 'text/plain; charset=utf-8') =>
  new Response(t, { status: 200, headers: { 'content-type': typ } });

describe('leseNummer / pruefAdresse', () => {
  it('takes only a plain number in a sane range', () => {
    expect(leseNummer('8443\n', 'text/plain; charset=utf-8')).toBe(8443);
    expect(leseNummer('<!doctype html>', 'text/html')).toBeNull();
    expect(leseNummer('8443', 'text/html')).toBeNull();
    expect(leseNummer('0', 'text/plain')).toBeNull();
    expect(leseNummer('70000', 'text/plain')).toBeNull();
  });
  it('asks the same name as the page', () => {
    expect(pruefAdresse('192.0.2.10', 8443)).toBe('https://192.0.2.10:8443/morfira-pruefung');
  });
});

describe('vertrauensProbe', () => {
  it('passes on 204 from the check port, without credentials', async () => {
    const aufrufe = antworten(text('8443'), new Response(null, { status: 204 }));
    expect(await vertrauensProbe()).toEqual({ ergebnis: 'bestanden', port: 8443 });
    expect(aufrufe[1]!.url).toBe(`https://${window.location.hostname}:8443/morfira-pruefung`);
    expect(aufrufe[1]!.init).toMatchObject({ mode: 'cors', credentials: 'omit', cache: 'no-store' });
  });

  it('fails when the browser refuses the connection (untrusted certificate, blocked port)', async () => {
    antworten(text('8443'), new TypeError('NetworkError when attempting to fetch resource.'));
    expect(await vertrauensProbe()).toEqual({ ergebnis: 'gescheitert', port: 8443 });
  });

  it('fails on anything but 204', async () => {
    antworten(text('8443'), new Response('x', { status: 200 }));
    expect((await vertrauensProbe()).ergebnis).toBe('gescheitert');
  });

  it('gives up after the deadline instead of waiting forever', async () => {
    vi.useFakeTimers();
    antworten(text('8443'), 'haengt');
    const p = vertrauensProbe(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await p).toEqual({ ergebnis: 'gescheitert', port: 8443 });
  });

  it('has no probe when the proxy names no port (SPA page or error)', async () => {
    const aufrufe = antworten(text('<!doctype html>', 'text/html'), new Response(null, { status: 204 }));
    expect(await vertrauensProbe()).toEqual({ ergebnis: 'ohne', port: null });
    expect(aufrufe).toHaveLength(1);
    antworten(new TypeError('x'), new Response(null, { status: 204 }));
    expect((await vertrauensProbe()).ergebnis).toBe('ohne');
  });
});
