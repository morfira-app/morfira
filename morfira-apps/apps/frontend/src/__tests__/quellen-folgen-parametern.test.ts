import { describe, it, expect } from 'vitest';
import {
  collectDataSourceParams,
  collectDataSourceRefs,
} from '../features/page-viewer/collect-token-refs.js';

/**
 * ADR 0135 — the last finding of the chain. The server runs every source **once** on page load,
 * with the parameters of that time. If a row button changes them afterwards (ADR 0132/0134), the
 * page stays mounted and the data stays: The dialog opened, and both cards in it said
 * “Keine Daten” (no data).
 *
 * `collectDataSourceRefs` only collected `page.elements.*` — a source that filters on
 * `${params.film}` was thus attached to nothing.
 */
describe('Eine Quelle nennt die Parameter, von denen sie abhängt', () => {
  it('findet den Parameter der Sammlungs-Karte — der echte Fall', () => {
    expect(
      collectDataSourceParams({
        type: 'record',
        collection: 'filme',
        filters: { record_key: '${params.film}' },
      })
    ).toEqual(['film']);
  });

  it('findet Parameter in verschachtelten Angaben', () => {
    expect(
      collectDataSourceParams({
        type: 'api',
        queryParams: { query: '${params.suche}', jahr: '${params.jahr}' },
      })
    ).toEqual(['suche', 'jahr']);
  });

  it('nennt jeden Parameter nur einmal', () => {
    expect(
      collectDataSourceParams({
        filters: { a: '${params.film}', b: '${params.film}' },
      })
    ).toEqual(['film']);
  });

  it('verwechselt Element-Referenzen nicht mit Parametern', () => {
    // The two collectors share the depth scan and must separate cleanly: Otherwise a
    // card would reload on every parameter change although it hangs on an element.
    const quelle = {
      queryParams: { q: '${page.elements.sammlung.value.titel}', f: '${params.film}' },
    };
    expect(collectDataSourceParams(quelle)).toEqual(['film']);
    expect(collectDataSourceRefs(quelle)).toEqual(['sammlung']);
  });

  it('kommt mit Quellen ohne Parameter zurecht', () => {
    expect(collectDataSourceParams({ type: 'record', collection: 'filme' })).toEqual([]);
    expect(collectDataSourceParams(null)).toEqual([]);
    expect(collectDataSourceParams(undefined)).toEqual([]);
  });

  it('greift auch in Listen', () => {
    expect(
      collectDataSourceParams({ where: [{ column: 'x', value: '${params.jahr}' }] })
    ).toEqual(['jahr']);
  });
});
