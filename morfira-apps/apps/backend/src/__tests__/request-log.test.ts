import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Request, Response, NextFunction } from 'express';

/**
 * Guard for ADR 0140, finding **B4**: production without a request log.
 *
 * `morgan('dev')` hung on `NODE_ENV !== 'production'` — a production instance thus wrote **no**
 * request log, and the request ID from ADR 0061 appeared in not a single log line. The thread that
 * was meant to tie a user report to a server line had only one end.
 *
 * Both are checked: that the line is produced (with ID, status and duration) and that it does **not**
 * end up depending on an environment condition again.
 */

const infoMock = vi.fn();
const warnMock = vi.fn();
vi.mock('../logger.js', () => ({
  logger: { info: infoMock, warn: warnMock, error: vi.fn() },
}));

const { requestLog, routePattern } = await import('../middleware/request-log.js');
// The level resolution is pure and comes from the real file — only the logger itself is a
// double (it would otherwise write into the test output).
const { resolveLogLevel } = await vi.importActual<typeof import('../logger.js')>('../logger.js');

/** A response double that can do only what the middleware needs: `finish` and `statusCode`. */
function fakeResponse(statusCode: number) {
  const handlers: Array<() => void> = [];
  return {
    statusCode,
    on: (event: string, cb: () => void) => {
      if (event === 'finish') handlers.push(cb);
    },
    finish: () => handlers.forEach((h) => h()),
  };
}

describe('requestLog — eine Zeile je Anfrage', () => {
  beforeEach(() => {
    infoMock.mockReset();
    warnMock.mockReset();
  });

  it('protokolliert Request-ID, Route, Status und Dauer', () => {
    const req = {
      method: 'GET',
      originalUrl: '/api/apps/1/pages/home?debug=1',
      baseUrl: '/api/apps',
      route: { path: '/:appId/pages/:slug' },
      requestId: 'abc-123',
      auth: { username: 'admin' },
    } as unknown as Request;
    const res = fakeResponse(200);
    const next = vi.fn() as unknown as NextFunction;

    requestLog(req, res as unknown as Response, next);
    expect(next).toHaveBeenCalled();
    res.finish();

    expect(infoMock).toHaveBeenCalledTimes(1);
    const felder = infoMock.mock.calls[0]![0] as Record<string, unknown>;
    expect(felder['requestId']).toBe('abc-123');
    expect(felder['route']).toBe('/api/apps/:appId/pages/:slug');
    expect(felder['status']).toBe(200);
    expect(felder['username']).toBe('admin');
    expect(typeof felder['durationMs']).toBe('number');
  });

  it('ein 5xx ist eine Warnung — wer die Stufe hochzieht, sieht die Fehlschläge trotzdem', () => {
    const req = { method: 'POST', originalUrl: '/api/apps/1/actions/2/run' } as unknown as Request;
    const res = fakeResponse(500);
    requestLog(req, res as unknown as Response, vi.fn() as unknown as NextFunction);
    res.finish();
    expect(warnMock).toHaveBeenCalledTimes(1);
    expect(infoMock).not.toHaveBeenCalled();
  });
});

describe('routePattern — gleichartige Anfragen fallen zusammen', () => {
  it('nimmt das Express-Muster, nicht den konkreten Pfad', () => {
    expect(
      routePattern({
        originalUrl: '/api/apps/17/pages/kunden',
        baseUrl: '/api/apps',
        route: { path: '/:appId/pages/:slug' },
      })
    ).toBe('/api/apps/:appId/pages/:slug');
  });

  it('ohne Treffer bleibt der rohe Pfad — **ohne** Query, dort stehen Nutzereingaben', () => {
    expect(routePattern({ originalUrl: '/api/unbekannt?suche=geheim' })).toBe('/api/unbekannt');
  });

  it('eine Router-Wurzel wird nicht zu einem doppelten Schrägstrich', () => {
    expect(routePattern({ originalUrl: '/api/apps', baseUrl: '/api/apps', route: { path: '/' } })).toBe(
      '/api/apps'
    );
  });
});

describe('resolveLogLevel — Stufe über LOG_LEVEL, still nur im Test', () => {
  it('Produktion protokolliert (das war der Befund)', () => {
    expect(resolveLogLevel(undefined, 'production')).toBe('info');
  });

  it('LOG_LEVEL gewinnt', () => {
    expect(resolveLogLevel('debug', 'production')).toBe('debug');
  });

  it('Testläufe bleiben still, sonst schreibt jede Suite mit', () => {
    expect(resolveLogLevel(undefined, 'test')).toBe('silent');
  });

  it('eine leere Angabe ist keine Stufe', () => {
    expect(resolveLogLevel('  ', 'production')).toBe('info');
  });
});

describe('Quelltext-Wächter: der Request-Log hängt an keiner Umgebungsbedingung', () => {
  const appSource = readFileSync(fileURLToPath(new URL('../app.ts', import.meta.url)), 'utf8');

  it('`requestLog` ist unbedingt eingehängt', () => {
    expect(appSource).toContain('app.use(requestLog)');
  });

  it('kein Logger mehr hinter `NODE_ENV !== \'production\'`', () => {
    expect(appSource).not.toMatch(/import morgan/);
    expect(appSource).not.toMatch(/NODE_ENV'\] !== 'production'/);
  });
});
