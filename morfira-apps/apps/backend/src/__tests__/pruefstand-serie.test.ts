import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';

/**
 * ADR 0492 — the memory of the test bench loop (`stand.json`) and the token cap. Findings from the
 * model runs of 2026-11-20: before and after backends shared the entry (false
 * “REGRESSION”), and the cap counted cache reads in full (the series aborted after two runs).
 */
const m = await import(resolve(import.meta.dirname, '../../../../scripts/pruefstand-serie.mjs'));

const ALT = 'dev+e1eec8c2aaaa';
const NEU = 'dev+fa400f9fbbbb';
// e1eec8c2 is an ancestor of fa400f9f.
const istVorfahr = (a: string, b: string) =>
  a === b || (a === 'e1eec8c2aaaa' && b === 'fa400f9fbbbb');

describe('Regression nur gegen denselben oder einen älteren Stand', () => {
  it('Nachher besteht, Vorher scheitert: keine Regression, Serie des Nachher bleibt', () => {
    const stand: Record<string, unknown> = {};
    const k = 'S1@claude-sonnet-5-5';
    expect(
      m.verrechne(stand, { bestanden: true }, k, { codeStand: NEU, istVorfahr })
    ).toMatchObject({ regression: false, serie: 1 });
    const r = m.verrechne(stand, { bestanden: false }, k, { codeStand: ALT, istVorfahr });
    expect(r).toMatchObject({ regression: false, rueckblick: true, serie: 1 });
    expect(stand[k]).toMatchObject({ stand: NEU, serie: 1, laeufe: 2 });
  });

  it('Vorher besteht, Nachher scheitert: das ist eine Regression', () => {
    const stand: Record<string, unknown> = {};
    const k = 'S1@m';
    m.verrechne(stand, { bestanden: true }, k, { codeStand: ALT, istVorfahr });
    expect(
      m.verrechne(stand, { bestanden: false }, k, { codeStand: NEU, istVorfahr })
    ).toMatchObject({ regression: true, rueckblick: false, serie: 0 });
  });

  it('derselbe Stand: bestanden, dann gescheitert = Regression (wie bisher)', () => {
    const stand: Record<string, unknown> = {};
    m.verrechne(stand, { bestanden: true }, 'k', { codeStand: NEU, istVorfahr });
    expect(
      m.verrechne(stand, { bestanden: false }, 'k', { codeStand: NEU, istVorfahr }).regression
    ).toBe(true);
  });

  it('unbekannter Stand gleicht nur unbekannt; Altbestand ohne Stände behält die alte Regel', () => {
    const stand: Record<string, unknown> = {};
    m.verrechne(stand, { bestanden: true }, 'k', { codeStand: NEU, istVorfahr });
    expect(
      m.verrechne(stand, { bestanden: false }, 'k', { codeStand: null, istVorfahr }).regression
    ).toBe(false);
    const alt: Record<string, unknown> = { k: { serie: 3, bestandenJe: true, laeufe: 3 } };
    expect(
      m.verrechne(alt, { bestanden: false }, 'k', { codeStand: NEU, istVorfahr }).regression
    ).toBe(true);
    expect(alt['k']).toMatchObject({ stand: NEU, bestandenAuf: [] });
  });

  it('gitRef: dev+commit und describe-Form, `dev` allein ist unbekannt', () => {
    expect(m.gitRef('dev+fa400f9fbbbb+geaendert')).toBe('fa400f9fbbbb');
    expect(m.gitRef('v0.9.0-12-gfa400f9f')).toBe('v0.9.0-12-gfa400f9f');
    expect(m.gitRef('dev')).toBeNull();
    expect(m.gitRef(null)).toBeNull();
  });
});

describe('Token-Deckel: Cache-Lesen zu einem Zehntel', () => {
  it('ein S1-Lauf mit warmem Cache zählt einen Bruchteil seiner Roh-Eingabe', () => {
    // Order of magnitude of the smoke test (run 881): ~900,000 input, of which ~850,000 from the cache.
    const t = { ein: 900_000, aus: 20_000, cacheGelesen: 850_000, cacheGeschrieben: 40_000 };
    expect(m.deckelTokens(t)).toBe(10_000 + 85_000 + 50_000);
    // Before: 900,000 per run ⇒ the cap of 2 million stopped after two runs.
    expect(Math.floor(2_000_000 / m.deckelTokens(t))).toBeGreaterThanOrEqual(10);
  });

  it('ohne Cache-Angaben zählt die Eingabe voll (alte Server, andere Anbieter)', () => {
    expect(m.deckelTokens({ ein: 1234, aus: 5 })).toBe(1234);
    expect(m.deckelTokens(undefined)).toBe(0);
  });

  it('tokensAus liest die LlmUsage', () => {
    expect(
      m.tokensAus({ inputTokens: 10, outputTokens: 2, cachedInputTokens: 7, cacheWriteTokens: 1 })
    ).toEqual({ ein: 10, aus: 2, cacheGelesen: 7, cacheGeschrieben: 1 });
  });
});

describe('Ziel und Stand-Schlüssel (ADR 0500, Nachlauf G4a/G4b)', () => {
  it('ohne PRUEFSTAND_URL kein Ziel — nie still eine Produktiv-Instanz', () => {
    expect(m.pruefstandZiel({})).toEqual({
      fehler: expect.stringMatching(/^PRUEFSTAND_URL fehlt/),
    });
    expect(m.pruefstandZiel({ PRUEFSTAND_URL: '  ' }).fehler).toBeDefined();
    expect(m.pruefstandZiel({ PRUEFSTAND_URL: '192.0.2.10' }).fehler).toMatch(/keine Adresse/);
    expect(m.pruefstandZiel({ PRUEFSTAND_URL: 'http://127.0.0.1:5180/' })).toEqual({
      basis: 'http://127.0.0.1:5180',
    });
  });

  it('eine Bedingung führt einen eigenen Eintrag (M2a: mit und ohne Bild)', () => {
    const mit = m.standSchluessel({ fall: 'S1', modell: 'claude-sonnet-5-5' });
    const ohne = m.standSchluessel({
      fall: 'S1',
      modell: 'claude-sonnet-5-5',
      bedingung: 'ohne-bild',
    });
    expect(mit).toBe('S1@claude-sonnet-5-5');
    expect(ohne).toBe('S1@claude-sonnet-5-5~ohne-bild');
    expect(
      m.standSchluessel({ fall: 'D1', modell: 'x', variante: 'gepflegt', bedingung: 'kalt' })
    ).toBe('D1@x#gepflegt~kalt');
    // The series run separately: what passes “without image” does not count for “with image”.
    const stand: Record<string, unknown> = {};
    m.verrechne(stand, { bestanden: true }, ohne, { codeStand: NEU });
    m.verrechne(stand, { bestanden: true }, ohne, { codeStand: NEU });
    expect(stand[mit]).toBeUndefined();
    expect(stand[ohne]).toMatchObject({ serie: 2 });
  });

  it('Namen wie bei --variante', () => {
    expect(m.namensFehler('--bedingung', null)).toBeNull();
    expect(m.namensFehler('--bedingung', 'ohne-bild')).toBeNull();
    expect(m.namensFehler('--bedingung', 'Ohne Bild')).toMatch(/nur Kleinbuchstaben/);
  });
});
