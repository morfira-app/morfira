/**
 * Service "Blick" (ADR 0396): `POST /blick` with `{ pfad, token, ansicht, foto? }` → measurements of the page,
 * on request plus a downscaled photo of the visible area (ADR 0490).
 * `GET /health` for Compose. Reachable only in the internal network `blick-net`, without an outlet.
 *
 * At most `BLICK_GLEICHZEITIG` Blicks at once (default 2), further ones wait until
 * `BLICK_WARTESCHLANGE` (default 4) is full — then 429. Every Blick has its own browser.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { chromium } from 'playwright-core';
import { AuftragFehler, blick, pruefeAuftrag } from './blick.js';

const PORT = Number(process.env['BLICK_PORT'] ?? 8090);
const ZIEL = process.env['BLICK_ZIEL'] ?? 'http://apps-frontend:80';
const GLEICHZEITIG = Number(process.env['BLICK_GLEICHZEITIG'] ?? 2);
const WARTESCHLANGE = Number(process.env['BLICK_WARTESCHLANGE'] ?? 4);
const ZEITLIMIT_MS = Number(process.env['BLICK_ZEITLIMIT_MS'] ?? 10000);
const MAX_KOERPER = 16 * 1024;

let laufend = 0;
const wartend: Array<() => void> = [];

async function mitPlatz<T>(fn: () => Promise<T>): Promise<T> {
  if (laufend >= GLEICHZEITIG) {
    if (wartend.length >= WARTESCHLANGE) throw new Ausgelastet();
    await new Promise<void>((weiter) => wartend.push(weiter));
  }
  laufend++;
  try {
    return await fn();
  } finally {
    laufend--;
    wartend.shift()?.();
  }
}

class Ausgelastet extends Error {}

function koerper(req: IncomingMessage): Promise<unknown> {
  return new Promise((ok, fehler) => {
    let laenge = 0;
    const teile: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      laenge += c.length;
      if (laenge > MAX_KOERPER) {
        fehler(new AuftragFehler('body too large'));
        req.destroy();
        return;
      }
      teile.push(c);
    });
    req.on('end', () => {
      try {
        ok(JSON.parse(Buffer.concat(teile).toString('utf8') || '{}'));
      } catch {
        fehler(new AuftragFehler('body: JSON'));
      }
    });
    req.on('error', fehler);
  });
}

function antwort(res: ServerResponse, status: number, daten: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(daten));
}

const server = createServer((req, res) => {
  void (async () => {
    if (req.method === 'GET' && req.url === '/health') return antwort(res, 200, { ok: true });
    if (req.method !== 'POST' || req.url !== '/blick') {
      return antwort(res, 404, { error: 'not found' });
    }
    try {
      const auftrag = pruefeAuftrag(await koerper(req));
      const ergebnis = await mitPlatz(async () => {
        const browser = await chromium.launch({ channel: 'chromium-headless-shell' });
        try {
          return await blick(auftrag, { ziel: ZIEL, browser, zeitlimitMs: ZEITLIMIT_MS });
        } finally {
          await browser.close();
        }
      });
      antwort(res, 200, ergebnis);
    } catch (err) {
      if (err instanceof AuftragFehler) return antwort(res, 400, { error: err.message });
      if (err instanceof Ausgelastet) return antwort(res, 429, { error: 'busy' });
      console.error('blick failed', err);
      antwort(res, 502, { error: err instanceof Error ? err.message.slice(0, 300) : 'failed' });
    }
  })();
});

server.listen(PORT, () => console.warn(`blick: listening on ${PORT}, target ${ZIEL}`));
