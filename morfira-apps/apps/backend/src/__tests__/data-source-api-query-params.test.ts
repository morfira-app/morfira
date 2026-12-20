import { describe, it, expect, vi } from 'vitest';
import type { ContextTree } from '@morfira/types';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { buildApiRequest, resolveQueryParams } =
  await import('../services/data-sources/sources/api-request.js');

/** Context with a search field — this is how a user's input value gets into the query. */
function ctx(eingabe: string): ContextTree {
  return {
    sys: {},
    user: { IS_ADMIN: true },
    app: { APP_ID: 1, APP_NAME: 'x' },
    page: { PAGE_ID: 0, elements: { suchfeld: { value: eingabe } } },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

const quelle = (extra: Record<string, unknown> = {}) => ({
  type: 'api',
  endpoint: 'https://example.com/search/movie',
  queryParams: { query: '${page.elements.suchfeld.value}', language: 'de-DE' },
  ...extra,
});

async function frage(eingabe: string, extra: Record<string, unknown> = {}): Promise<URL | null> {
  const req = await buildApiRequest(quelle(extra), ctx(eingabe), true);
  return req ? new URL(req.url) : null;
}

/**
 * ADR 0113 — the measurement series from spike V2, as a guard.
 *
 * Through the address text, `&`, `+` and `#` broke the request: `Fast & Furious` arrived as `Fast `
 * and invented a second parameter, `#Zeitgeist` even deleted all following parameters.
 * Transferred as pairs, each of these titles stays one value.
 */
describe('queryParams: der Wert bleibt ein Wert', () => {
  const titel = [
    'Matrix',
    'Der Herr der Ringe',
    'Fast & Furious',
    'Wer? Wie? Was?',
    'Rock + Roll',
    '#Zeitgeist',
    'Amélie',
    '100 % Wolf',
    'Was nun, Herr Meier/Müller?',
  ];

  for (const t of titel) {
    it(`überträgt ${JSON.stringify(t)} unverändert`, async () => {
      const url = await frage(t);
      expect(url?.searchParams.get('query')).toBe(t);
      // The second parameter survives — exactly what it did not do with `#` in the address text.
      expect(url?.searchParams.get('language')).toBe('de-DE');
    });
  }

  it('schleust keinen fremden Parameter ein — die Injektions-Lücke ist zu', async () => {
    const url = await frage('Matrix&include_adult=true');
    expect(url?.searchParams.get('query')).toBe('Matrix&include_adult=true');
    expect(url?.searchParams.get('include_adult')).toBeNull();
    expect([...(url?.searchParams.keys() ?? [])].sort()).toEqual(['language', 'query']);
  });

  it('hängt an eine Adresse an, die schon eine Query trägt', async () => {
    const url = await frage('Matrix', { endpoint: 'https://example.com/search?api=v3' });
    expect(url?.searchParams.get('api')).toBe('v3');
    expect(url?.searchParams.get('query')).toBe('Matrix');
  });
});

describe('queryParams: Bremse und leere Werte', () => {
  it('fragt nichts ab, solange ein PFLICHT-Parameter einen unaufgelösten Token trägt', async () => {
    const ds = {
      type: 'api',
      endpoint: 'https://example.com/x',
      queryParams: { q: '${params.fehlt}' },
    };
    expect(await buildApiRequest(ds, ctx(''), true)).toBeNull();
  });

  it('ein OPTIONALER Parameter ohne Wert bremst nicht — er ist einfach nicht gesetzt', async () => {
    // `skipEmptyQuery` declares every parameter optional. Then “has no value yet” is the same
    // as “is empty”: not set.
    //
    // Without this distinction an optional filter over an input field was **not buildable**:
    // a select field with the default “All” has the initial value `''`, and an empty initial value
    // is deliberately not prefilled on the server (ADR 0161). On first load the placeholder was thus
    // still in the parameter — and the list, which would have been complete without a filter, stayed
    // empty because nothing was asked at all. That is exactly how the monitoring run list vanished
    // when it got its three filters.
    const ds = {
      type: 'api',
      endpoint: 'https://example.com/x',
      queryParams: { agent: '${page.elements.fehlt.value}', status: 'ok' },
      skipEmptyQuery: true,
    };
    const req = await buildApiRequest(ds, ctx(''), true);
    expect(req, 'die Quelle fragt an').not.toBeNull();
    const url = new URL(req!.url);
    expect(url.searchParams.has('agent'), 'der wertlose Filter reist nicht mit').toBe(false);
    expect(url.searchParams.get('status'), 'der gesetzte schon').toBe('ok');
  });

  it('die Adresse bremst weiter — ein Pfad ohne Wert ist eine andere Adresse', async () => {
    // The relaxation applies only to query parameters. `/traces/${…}` has to wait: `/traces/` would
    // not be the same request with one filter fewer, but an entirely different one.
    const ds = {
      type: 'api',
      endpoint: 'https://example.com/traces/${params.fehlt}',
      queryParams: { a: 'b' },
      skipEmptyQuery: true,
    };
    expect(await buildApiRequest(ds, ctx(''), true)).toBeNull();
  });

  it('die Bremse greift vor dem Kodieren — sonst wäre aus ${…} längst %24%7B geworden', async () => {
    expect(await resolveQueryParams({ q: '${params.fehlt}' }, async (v) => v, false)).toBeNull();
  });

  it('ein leerer Wert bleibt stehen — außer die Quelle bittet darum, ihn wegzulassen', async () => {
    expect((await frage(''))?.searchParams.get('query')).toBe('');
    const ohne = await frage('', { skipEmptyQuery: true });
    expect(ohne?.searchParams.has('query')).toBe(false);
    expect(ohne?.searchParams.get('language')).toBe('de-DE');
  });

  it('eine noch leere Editor-Zeile ist kein Parameter', async () => {
    expect(await resolveQueryParams({ '': 'x', a: '1' }, async (v) => v, false)).toEqual({
      a: '1',
    });
  });
});

describe('queryParams: Bestandsverhalten', () => {
  it('eine Quelle ohne queryParams baut die Adresse wie zuvor', async () => {
    const ds = { type: 'api', endpoint: 'https://example.com/x?a=1' };
    expect((await buildApiRequest(ds, ctx(''), true))?.url).toBe('https://example.com/x?a=1');
  });

  it('der alte Weg über den Adress-Text funktioniert weiter — mit seiner bekannten Schwäche', async () => {
    const ds = { type: 'api', endpoint: 'https://example.com/x?q=${page.elements.suchfeld.value}' };
    const req = await buildApiRequest(ds, ctx('Fast & Furious'), true);
    // Still broken as before: that is the reason for the pairs — not a bug of this change.
    expect(new URL(req!.url).searchParams.get('q')).toBe('Fast ');
  });
});
