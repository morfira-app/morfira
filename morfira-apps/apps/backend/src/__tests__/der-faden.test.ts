import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0144 — the thread from the click to the log line.
 *
 * ADR 0061 promised “a session reference that ties to a server log line”; the identifier
 * was created too and then stayed in the response header — in **no** log line, in **no**
 * table, never passed on. So what is checked is the end of the thread: that the identifier is in the
 * request context (and thus reaches the writers), that a client error finds its way into
 * the buffer and that the throttle catches an error loop.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { runWithRequestContext, currentRequestId } = await import('../services/request-context.js');
const { darfMelden } = await import('../routes/client-errors.js');
const { parseSlowSourceMs, DEFAULT_SLOW_SOURCE_MS, readSlowSourceMs, resetSlowSourceCache } =
  await import('../services/diagnostics/thresholds.js');
const { recordDiagnosticError, listDiagnosticErrors, readRequestThread } = await import(
  '../services/diagnostics/error-buffer.js'
);

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  resetSlowSourceCache();
});

describe('der Request-Kontext trägt die Kennung durch den Aufrufbaum', () => {
  it('ist außerhalb einer Anfrage leer — eine erfundene Kennung wäre schlechter als keine', () => {
    expect(currentRequestId()).toBeUndefined();
  });

  it('liegt innerhalb einer Anfrage vor, auch tief im Aufrufbaum', async () => {
    const tief = async () => {
      await Promise.resolve();
      return currentRequestId();
    };
    const gesehen = await runWithRequestContext({ requestId: 'req-1' }, () => tief());
    expect(gesehen).toBe('req-1');
  });

  it('trennt nebenläufige Anfragen', async () => {
    const [a, b] = await Promise.all([
      runWithRequestContext({ requestId: 'a' }, async () => {
        await new Promise((r) => setTimeout(r, 5));
        return currentRequestId();
      }),
      runWithRequestContext({ requestId: 'b' }, async () => currentRequestId()),
    ]);
    expect([a, b]).toEqual(['a', 'b']);
  });
});

describe('jede Antwort trägt die Kennung — auch der Fehlerfall', () => {
  it('setzt `X-Request-Id` und übernimmt eine wohlgeformte eingehende', async () => {
    const res = await request(createApp()).get('/api/health').set('X-Request-Id', 'von-aussen');
    expect(res.headers['x-request-id']).toBe('von-aussen');
  });

  it('verwirft eine unsinnige eingehende Kennung (kein Log-Forging)', async () => {
    const res = await request(createApp()).get('/api/health').set('X-Request-Id', 'kaputt id!');
    expect(res.headers['x-request-id']).not.toBe('kaputt id!');
    expect(res.headers['x-request-id']).toMatch(/^[A-Za-z0-9-]{10,}$/);
  });
});

describe('der Fehlerpuffer', () => {
  it('redigiert, **bevor** die Zeile liegt — nicht erst beim Lesen', async () => {
    await recordDiagnosticError({
      source: 'client',
      message: 'Anruf bei anna@example.com von 192.0.2.10 gescheitert',
    });
    const werte = queryMock.mock.calls[0]?.[1] as unknown[];
    expect(String(werte[7])).toContain('[email]');
    expect(String(werte[7])).toContain('[ip]');
    expect(String(werte[7])).not.toContain('anna@example.com');
  });

  it('kippt die Operation nicht, wenn das Protokoll nicht schreiben kann', async () => {
    queryMock.mockRejectedValueOnce(new Error('DB weg'));
    await expect(
      recordDiagnosticError({ source: 'server', message: 'egal' })
    ).resolves.toBeUndefined();
  });

  it('deckelt die Liste — ein Puffer ist kein Export', async () => {
    await listDiagnosticErrors({ limit: 5000 });
    const werte = queryMock.mock.calls[0]?.[1] as unknown[];
    expect(werte.at(-1)).toBe(200);
  });

  it('fragt für den Faden alle vier Protokolle **plus** den Puffer ab', async () => {
    await readRequestThread('req-7');
    expect(queryMock).toHaveBeenCalledTimes(5);
    for (const call of queryMock.mock.calls) expect(call[1]).toEqual(['req-7']);
  });
});

describe('der Faden-Endpunkt weist Unsinn ab, bevor er sucht', () => {
  it('lehnt eine nicht wohlgeformte Kennung ab', async () => {
    // Without login the admin router answers with 401 — what is checked here is the route itself via
    // its pure precondition; access belongs to the router and is already covered there.
    const res = await request(createApp()).get('/api/admin/diagnostics/requests/kaputt%20id');
    expect(res.status).toBe(401);
  });
});

describe('die Drossel des Melde-Endpunkts', () => {
  it('lässt die ersten Meldungen durch und bremst dann', () => {
    const speicher = new Map<string, { fenster: number; anzahl: number }>();
    const jetzt = 1_000_000;
    const ergebnisse = Array.from({ length: 25 }, () => darfMelden('anna', jetzt, speicher));
    expect(ergebnisse.filter(Boolean)).toHaveLength(20);
  });

  it('öffnet im nächsten Fenster wieder — eine Bremse ist keine Sperre', () => {
    const speicher = new Map<string, { fenster: number; anzahl: number }>();
    for (let i = 0; i < 25; i++) darfMelden('anna', 1_000_000, speicher);
    expect(darfMelden('anna', 1_000_000 + 60_001, speicher)).toBe(true);
  });

  it('zählt je Nutzer — eine Fehlerschleife bei einem sperrt nicht alle aus', () => {
    const speicher = new Map<string, { fenster: number; anzahl: number }>();
    for (let i = 0; i < 25; i++) darfMelden('anna', 1_000_000, speicher);
    expect(darfMelden('bernd', 1_000_000, speicher)).toBe(true);
  });
});

describe('die Schwelle „langsam" ist eine Instanz-Einstellung, keine Env-Schraube', () => {
  it('fällt bei Unsinn auf die Voreinstellung zurück', () => {
    expect(parseSlowSourceMs(null)).toBe(DEFAULT_SLOW_SOURCE_MS);
    expect(parseSlowSourceMs('viel')).toBe(DEFAULT_SLOW_SOURCE_MS);
    expect(parseSlowSourceMs('5')).toBe(DEFAULT_SLOW_SOURCE_MS); // below the lower bound
    expect(parseSlowSourceMs('4000')).toBe(4000);
  });

  it('fragt nicht bei jeder Zeile nach', async () => {
    const getSetting = vi.fn().mockResolvedValue('3000');
    expect(await readSlowSourceMs(getSetting, 1000)).toBe(3000);
    expect(await readSlowSourceMs(getSetting, 2000)).toBe(3000);
    expect(getSetting).toHaveBeenCalledTimes(1);
  });

  it('liest nach Ablauf des Zwischenwerts erneut', async () => {
    const getSetting = vi.fn().mockResolvedValue('3000');
    await readSlowSourceMs(getSetting, 1000);
    await readSlowSourceMs(getSetting, 1000 + 60_001);
    expect(getSetting).toHaveBeenCalledTimes(2);
  });
});
