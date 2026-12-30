import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import { blick, FOTO_MAX_BYTES } from '../blick.js';

/** Width and height from the first SOF segment of a JPEG. */
function jpegMass(b: Buffer): { breite: number; hoehe: number } | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marke = b[i + 1]!;
    const laenge = b.readUInt16BE(i + 2);
    if (marke >= 0xc0 && marke <= 0xc3) {
      return { hoehe: b.readUInt16BE(i + 5), breite: b.readUInt16BE(i + 7) };
    }
    i += 2 + laenge;
  }
  return null;
}

/**
 * The Blick against a rebuilt page with **known** findings (ADR 0396): empty space under a
 * search field, a list that scrolls inside while the page scrolls, small buttons and fields in
 * different places (row, table header, form), a word
 * that breaks in the middle of the word — and one that breaks at the hyphen (no finding). Plus a
 * foreign request that must never arrive, and an API error.
 *
 * Needs a browser: runs with `BLICK_BROWSER=1` (`pnpm test:blick`), otherwise skipped. In
 * CI there is none — hence the separate command, like `test:pg`.
 */
const MIT_BROWSER = process.env['BLICK_BROWSER'] === '1';

const SEITE = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font: 16px sans-serif; }
  .huelle { height: 100vh; display: flex; flex-direction: column; }
  main { flex: 1; overflow: auto; padding: 8px; }
  .zelle { position: relative; height: 128px; margin-bottom: 8px; }
  .liste { height: 200px; overflow: auto; }
  .schmal { width: 60px; word-break: break-all; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
</style></head><body><div class="huelle"><main>
  <div class="zelle" data-ref="suche"><label for="s">Kunde</label><input id="s" style="height:38px;box-sizing:border-box"></div>
  <div class="zelle" data-ref="kachel" style="height:60px"><span class="sr-only">Kritisch:</span> 3 offene Mängel</div>
  <div class="zelle" data-ref="liste" style="height:200px"><div class="liste">${'<p>Zeile</p>'.repeat(40)}</div></div>
  <div class="zelle" data-ref="tabelle" style="height:900px"><table>
    <thead><tr><th></th><th></th><th><input aria-label="Status" style="height:24px;width:80px;box-sizing:border-box"></th></tr></thead>
    <tbody><tr>
    <td class="schmal">Präsentkorbgroß</td><td style="width:70px">WC-Spülkasten</td>
    <td><button aria-label="Abgeholt" style="height:24px;width:80px">Abgeholt</button></td>
  </tr></tbody></table><button style="height:30px;width:90px">Speichern</button></div>
  <div class="zelle" data-ref="heute" style="width:300px"><div style="overflow-x:auto"><table style="width:700px">
    <tbody><tr><td style="width:250px">Albrecht</td><td style="width:250px">KG</td>
    <td><button style="height:48px;width:140px">Nicht erschienen</button></td></tr></tbody>
  </table></div><button style="height:48px;width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Patientenakte öffnen</button></div>
  <div class="zelle" data-ref="wartend" style="height:300px"><div data-wartet="">Bitte oben einen Auftrag antippen.</div></div>
  <div class="zelle" data-ref="monat" style="height:60px"><button data-testid="calendar-bar" style="height:44px;width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">09:00 Baubesprechung Rohbau</button></div>
  <div style="height:60px;overflow:hidden"><div data-ref="regen" style="height:100%"><button style="height:64px;width:200px">Regen-Abbruch</button></div></div>
  <div style="height:60px;overflow:hidden"><div data-ref="passt" style="height:100%"><button style="height:48px;width:200px">Passt genau</button></div></div>
  <div style="height:60px;overflow:hidden"><div data-ref="rollt" style="height:100%;overflow-y:auto"><button style="height:90px;width:200px">Erreichbar</button></div></div>
  <img src="https://example.com/fremd.png" alt="">
</main></div><script>
  fetch('/api/kaputt');
  // The reload follows the page load, as in the viewer: arriving first, its error would be reset by it.
  fetch('/api/apps/arch/pages/maengel').then(() => fetch('/api/apps/arch/pages/7/resolve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ elementIds: [1] }) }));
  setTimeout(() => { document.documentElement.dataset.pageReady = 'true'; }, 300);
</script></body></html>`;

describe.skipIf(!MIT_BROWSER)('Blick gegen eine Seite mit bekannten Befunden', () => {
  let server: Server;
  let ziel = '';
  let browser: Browser;
  /** BA8: the page response can be made to fail — as under the address's rate limit. */
  let seitenStatus = 200;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/api/apps/arch/pages/maengel' && seitenStatus !== 200) {
        res.writeHead(seitenStatus, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      // A deferred source whose error only the reload reports (BA8).
      if (req.url === '/api/apps/arch/pages/7/resolve' && req.method === 'POST') {
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ data: {}, errors: { '1': { kind: 'failed', detail: 'kpi' } } }));
        return;
      }
      if (req.url === '/api/apps/arch/pages/maengel') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            data: {
              elements: [
                { id: 1, ref_name: 'liste' },
                { id: 2, ref_name: 'tabelle' },
              ],
              layout: { items: [{ elementId: 1, fillY: true }] },
              elementErrors: { '2': { kind: 'failed', detail: 'boom' } },
            },
          })
        );
        return;
      }
      if (req.url?.startsWith('/api/')) {
        res.writeHead(500).end('{}');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(SEITE);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    ziel = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch({ channel: 'chromium-headless-shell' });
    browser.on('disconnected', () => undefined);
  });
  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((ok) => server?.close(() => ok()));
  });

  it('misst Leerraum, inneres Scrollen, kleine Ziele und Wortumbrüche', async () => {
    const e = await blick(
      { pfad: '/arch/maengel', token: 't'.repeat(40), ansicht: 'desktop' },
      { ziel, browser }
    );
    expect(e.bereit).toBe(true);
    const nach = Object.fromEntries(e.roh.elemente.map((x) => [x.ref, x]));
    // Search field: label + 38 px field in a 128 px cell → clearly empty space below.
    expect(nach['suche']!.leerUnten).toBeGreaterThan(40);
    expect(nach['liste']!.innenVerdeckt).toBeGreaterThan(500);
    // A read-aloud text (`sr-only`, 1 × 1 px, `overflow: hidden`) is no content behind a
    // scroll edge (ADR 0498): before, it counted with 19 px and made every tile with sound a finding.
    expect(nach['kachel']!.innenVerdeckt).toBe(0);
    // The page scrolls itself (in the content area, not in the document).
    expect(e.roh.seitenHoehe).toBeGreaterThan(e.roh.fensterHoehe);
    // Kind and place decide the remedy: row button, filter in the header, form field, button element.
    expect(e.roh.kleineZiele).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Abgeholt',
          hoehe: 24,
          art: 'knopf',
          wo: 'zeile',
          ref: 'tabelle',
        }),
        expect.objectContaining({ name: 'Status', art: 'feld', wo: 'kopf', ref: 'tabelle' }),
        expect.objectContaining({
          name: 'Kunde',
          hoehe: 38,
          art: 'feld',
          wo: 'sonst',
          ref: 'suche',
        }),
        expect.objectContaining({ name: 'Speichern', art: 'knopf', wo: 'sonst', ref: 'tabelle' }),
      ])
    );
    // ADR 0410 (physio demo PH7): large enough, but visible only by swiping sideways — and a
    // label that is truncated in the button itself. Neither is a small target.
    expect(e.roh.angeschnitten).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Nicht erschienen',
          breite: 140,
          sichtbar: 0,
          grund: 'scrollt',
          wo: 'zeile',
          ref: 'heute',
        }),
        expect.objectContaining({ name: 'Patientenakte öffnen', grund: 'text', ref: 'heute' }),
      ])
    );
    // BA37: waiting for a selection — the empty area is marked, elsewhere the mark is missing.
    expect(nach['wartend']).toMatchObject({ wartet: true });
    expect(nach['wartend']!.leerUnten).toBeGreaterThan(200);
    expect(nach['suche']!.wartet).toBeUndefined();
    // BA35: a bar in the calendar is told apart from a button.
    expect(e.roh.angeschnitten).toContainEqual(
      expect.objectContaining({ ref: 'monat', grund: 'text', wo: 'termin' })
    );
    // BA32: the grid cell outside the element cuts the 64 px button off at 60 px. What fits, and what
    // lies in a box that scrolls, is not cut off.
    expect(e.roh.angeschnitten).toContainEqual(
      expect.objectContaining({ ref: 'regen', grund: 'hoehe', breite: 64, sichtbar: 60 })
    );
    for (const name of ['Speichern', 'Passt genau', 'Erreichbar'])
      expect(e.roh.angeschnitten.map((a) => a.name)).not.toContain(name);
    expect(e.roh.wortUmbrueche).toContain('Präsentkorbgroß');
    expect(e.roh.wortUmbrueche.join(' ')).not.toMatch(/Spülkasten|WC/);
    expect(e.apiFehler).toEqual(['500 /api/kaputt']);
    expect(e.fuellend).toEqual(['liste']);
    expect(e.quellenFehler).toEqual([
      { ref: 'liste', art: 'failed', detail: 'kpi' },
      { ref: 'tabelle', art: 'failed', detail: 'boom' },
    ]);
    expect(e.seiteNichtGeladen).toBeUndefined();
  });

  it('meldet eine Seite, deren Antwort scheitert (BA8)', async () => {
    seitenStatus = 429;
    try {
      const e = await blick(
        { pfad: '/arch/maengel', token: 't'.repeat(40), ansicht: 'desktop' },
        { ziel, browser }
      );
      expect(e.seiteNichtGeladen).toEqual({ status: 429 });
      expect(e.apiFehler).toContain('429 /api/apps/arch/pages/maengel');
    } finally {
      seitenStatus = 200;
    }
  });

  it('fotografiert nur auf Verlangen, verkleinert und als JPEG (ADR 0490)', async () => {
    const ohne = await blick(
      { pfad: '/arch/maengel', token: 't'.repeat(40), ansicht: 'desktop' },
      { ziel, browser }
    );
    expect(ohne.foto).toBeUndefined();
    for (const [ansicht, breite, hoehe] of [
      ['desktop', 1200, 750],
      ['tablet', 820, 1180],
    ] as const) {
      const e = await blick(
        { pfad: '/arch/maengel', token: 't'.repeat(40), ansicht, foto: true },
        { ziel, browser }
      );
      expect(e.fotoFehler).toBeUndefined();
      const f = e.foto!;
      const bild = Buffer.from(f.base64, 'base64');
      // JPEG signature and the dimensions from the SOF0 header — not just what the service claims.
      expect(bild.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(jpegMass(bild)).toEqual({ breite, hoehe });
      expect(f).toMatchObject({ mediaType: 'image/jpeg', breite, hoehe, bytes: bild.length });
      expect(f.bytes).toBeLessThanOrEqual(FOTO_MAX_BYTES);
      // The measurement stays the same: the photo changes nothing about the rest of the result.
      expect(e.roh.wortUmbrueche).toContain('Präsentkorbgroß');
    }
  });

  it('bricht jede Anfrage an einen anderen Ursprung ab', async () => {
    // The image on example.com is requested and never loaded — the console reports the abort.
    const e = await blick(
      { pfad: '/x', token: 't'.repeat(40), ansicht: 'tablet' },
      { ziel, browser }
    );
    expect(e.konsole.join(' ')).toMatch(/ERR_FAILED/);
  });
});
