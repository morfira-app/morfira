import { describe, it, expect } from 'vitest';
import { resolveTokens } from '@morfira/token-resolver';
import type { ContextTree } from '@morfira/types';

/**
 * The question of a council may come from the page (`${page.elements.frage.value}`) — otherwise
 * the council always answers the same question entered in the editor.
 *
 * **Resolution happens in the browser.** The page context with the values of the other elements lives there;
 * the route does not get it sent along and would leave the token as a literal — which then
 * lands literally as the question in the model (the resolver deliberately leaves the unresolvable standing, so that
 * typos stand out). That is exactly how the element behaved before this change.
 */

const tree = (elements: Record<string, unknown>): ContextTree =>
  ({
    sys: { LOCALE: 'de' },
    user: { USERNAME: 'tester' },
    app: { APP_ID: 1, APP_NAME: 'Demo' },
    page: { PAGE_ID: 1, PAGE_NAME: '', PAGE_SLUG: 'x', elements },
    params: {},
    flow: {},
  }) as unknown as ContextTree;

describe('Gremium: Frage und Modell aus dem Seiten-Kontext', () => {
  it('setzt den Wert eines Eingabefeldes in die Frage ein', () => {
    const t = tree({ input_2: { value: 'Soll ein Tempolimit kommen?', _type: 'text' } });
    expect(resolveTokens('${page.elements.input_2.value}', t)).toBe('Soll ein Tempolimit kommen?');
  });

  it('lässt ein unbekanntes Token stehen — der Grund, warum im Browser aufgelöst wird', () => {
    // Server-side `page.elements` is empty; exactly this literal used to go out as the question.
    expect(resolveTokens('${page.elements.input_2.value}', tree({}))).toBe(
      '${page.elements.input_2.value}'
    );
  });

  it('löst auch eingebettete Tokens auf', () => {
    const t = tree({ thema: { value: 'Tempolimit', _type: 'text' } });
    expect(resolveTokens('Bewerte das Thema: ${page.elements.thema.value}', t)).toBe(
      'Bewerte das Thema: Tempolimit'
    );
  });

  it('erlaubt eine Modellwahl über ein Auswahlfeld', () => {
    const t = tree({ gremium: { value: '@env/rat-der-stimmen', _type: 'select' } });
    expect(resolveTokens('${page.elements.gremium.value}', t)).toBe('@env/rat-der-stimmen');
  });

  it('lässt eine feste Frage unverändert', () => {
    expect(resolveTokens('Was meint der Rat?', tree({}))).toBe('Was meint der Rat?');
  });
});
