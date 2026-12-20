// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { buildPageQuery } from '../hooks/use-page-data.js';

/**
 * Page parameters must travel with the fetch: the server already resolves the data sources on
 * load, so a `${params.X}` in the endpoint of an `api` source needs the value there. If it was
 * missing, the token went literally to the target API and deep links never delivered data.
 */
describe('buildPageQuery', () => {
  it('ist leer, wenn es nichts zu übergeben gibt', () => {
    expect(buildPageQuery()).toBe('');
    expect(buildPageQuery({})).toBe('');
    expect(buildPageQuery({}, false)).toBe('');
  });

  it('übergibt Seiten-Parameter', () => {
    expect(buildPageQuery({ note_id: '42' })).toBe('?note_id=42');
  });

  it('übergibt mehrere Parameter', () => {
    const query = buildPageQuery({ a: '1', b: '2' });
    expect(query.startsWith('?')).toBe(true);
    expect(new URLSearchParams(query.slice(1)).get('a')).toBe('1');
    expect(new URLSearchParams(query.slice(1)).get('b')).toBe('2');
  });

  it('kodiert Sonderzeichen', () => {
    const query = buildPageQuery({ q: 'a b&c=d' });
    expect(new URLSearchParams(query.slice(1)).get('q')).toBe('a b&c=d');
  });

  it('lässt leere Werte weg', () => {
    // A cleared URL filter should not arrive at the server as an empty parameter.
    expect(buildPageQuery({ leer: '', gesetzt: 'x' })).toBe('?gesetzt=x');
  });

  it('hängt das Debug-Flag an', () => {
    expect(buildPageQuery(undefined, true)).toBe('?debug=1');
    const query = buildPageQuery({ note_id: '42' }, true);
    expect(new URLSearchParams(query.slice(1)).get('note_id')).toBe('42');
    expect(new URLSearchParams(query.slice(1)).get('debug')).toBe('1');
  });

  it('lässt den Inspektionsmodus gegen einen gleichnamigen Parameter gewinnen', () => {
    expect(new URLSearchParams(buildPageQuery({ debug: '0' }, true).slice(1)).get('debug')).toBe(
      '1'
    );
  });
});

// ── isSamePageKey (ADR 0097) ───────────────────────────────────────────────────────────────────
// `placeholderData` may only leave the previous response in place if it is the SAME page —
// across page boundaries the placeholder would be foreign content, worse than any loading surface.
import { isSamePageKey } from '../hooks/use-page-data.js';

describe('isSamePageKey', () => {
  const key = (apiBase: string, appId: number, slug: string, locale = 'de', suffix = '') =>
    ['page', apiBase, appId, slug, locale, suffix] as const;

  it('gleiche Seite: nur Params/Locale/Debug wechselten', () => {
    expect(isSamePageKey(key('/api/apps', 1, 'home', 'de', '?a=1'), '/api/apps', 1, 'home')).toBe(
      true
    );
    expect(isSamePageKey(key('/api/apps', 1, 'home', 'en'), '/api/apps', 1, 'home')).toBe(true);
  });

  it('andere Seite, App oder Endpunkt-Familie: kein Platzhalter', () => {
    expect(isSamePageKey(key('/api/apps', 1, 'home'), '/api/apps', 1, 'liste')).toBe(false);
    expect(isSamePageKey(key('/api/apps', 1, 'home'), '/api/apps', 2, 'home')).toBe(false);
    expect(isSamePageKey(key('/api/apps', 1, 'home'), '/api/public/apps', 1, 'home')).toBe(false);
  });

  it('ohne vorige Query: kein Platzhalter', () => {
    expect(isSamePageKey(undefined, '/api/apps', 1, 'home')).toBe(false);
  });
});
