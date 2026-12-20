import { readFileSync } from 'node:fs';
import dns from 'node:dns';
import net from 'node:net';
import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * ADR 0373 — fetches to remote hosts with an IPv6 address intermittently failed in the container
 * (`ETIMEDOUT`), and the flow only reported “fetch failed”. Three guards: IPv4 first at startup,
 * network errors with target and reason, and a skipped step leaves an error envelope that an
 * error branch can check (the latter in `action-engine.test.ts`).
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/instance-settings.js', () => ({
  getInstanceSetting: vi.fn(async () => null),
}));

const { performHttpRequest, abrufFehler } = await import('../services/http-fetch.js');
const { setzeNetzVorgaben, VERSUCH_JE_ADRESSE_MS } = await import('../services/netz-vorgaben.js');

afterEach(() => vi.unstubAllGlobals());

/** This is how Node reports a `fetch` error before the response: “fetch failed”, the reason in `cause`. */
function netzFehler(code: string): TypeError {
  return new TypeError('fetch failed', {
    cause: Object.assign(new Error(`connect ${code}`), { code }),
  });
}

describe('IPv4 zuerst', () => {
  it('setzt die Reihenfolge der Namensauflösung und die Wartezeit je Adresse', () => {
    dns.setDefaultResultOrder('verbatim');
    net.setDefaultAutoSelectFamilyAttemptTimeout(250);
    setzeNetzVorgaben();
    expect(dns.getDefaultResultOrder()).toBe('ipv4first');
    // Node's 250 ms were not enough: the IPv4 setup took up to 2.2 s as measured, Node fell back to the
    // missing IPv6.
    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBe(VERSUCH_JE_ADRESSE_MS);
    expect(VERSUCH_JE_ADRESSE_MS).toBeGreaterThanOrEqual(2000);
  });

  it('der Server setzt sie beim Start, vor dem Lauschen', () => {
    const quelle = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    const aufruf = quelle.indexOf('setzeNetzVorgaben();');
    expect(aufruf).toBeGreaterThan(-1);
    expect(aufruf).toBeLessThan(quelle.indexOf('app.listen('));
  });
});

describe('Netzfehler nennen Ziel und Grund', () => {
  it('statt „fetch failed": Gegenstelle, Grund in Worten und Code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(netzFehler('ETIMEDOUT')));
    await expect(
      performHttpRequest({
        url: 'https://musicbrainz.org/ws/2/release/',
        method: 'GET',
        resolveDns: false,
      })
    ).rejects.toThrow(
      'musicbrainz.org nicht erreichbar: Zeitüberschreitung beim Verbindungsaufbau (ETIMEDOUT)'
    );
  });

  it('kennt die eigene Zeitgrenze und unbekannte Codes', () => {
    const zeit = Object.assign(new Error('aborted'), { name: 'TimeoutError' });
    expect(abrufFehler('https://a.example/x', zeit).message).toBe(
      'a.example nicht erreichbar: Zeitlimit überschritten'
    );
    expect(abrufFehler('https://a.example/x', netzFehler('EPROTO')).message).toBe(
      'a.example nicht erreichbar: connect EPROTO (EPROTO)'
    );
  });

  it('behält den ursprünglichen Fehler als Ursache', () => {
    const ursprung = netzFehler('ECONNREFUSED');
    expect(abrufFehler('https://a.example', ursprung).cause).toBe(ursprung);
  });
});
