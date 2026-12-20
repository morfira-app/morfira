import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { resolveTokens } from '../index.js';

/**
 * Page “Bücher” (books) (2026-10-30): Google Books returned no publisher for the “Wunschbuchladen”
 * (wish bookstore), and the saved book had `${vars.matches.0.volumeInfo.publisher}` as its
 * publisher. Anyone who takes over values gets an empty string for a missing leaf of an existing
 * variable — a typo in the variable name, by contrast, stays visible (rule 15i).
 */
const kontext = {
  sys: {},
  user: { USERNAME: 'admin' },
  app: { APP_ID: 1 },
  page: { PAGE_ID: 1, elements: {} },
  params: {},
  flow: {},
  vars: { matches: [{ volumeInfo: { title: 'Wunschbuchladen', publisher: null } }] },
} as unknown as ContextTree;

const ueber = (t: string) => resolveTokens(t, kontext, false, { fehlendesBlattLeer: true });

describe('Ein fehlendes Blatt beim Übernehmen', () => {
  it('wird leer, wenn die Variable existiert — fehlend oder null', () => {
    expect(ueber('${vars.matches.0.volumeInfo.title}')).toBe('Wunschbuchladen');
    expect(ueber('${vars.matches.0.volumeInfo.authors.0}')).toBe('');
    expect(ueber('${vars.matches.0.volumeInfo.publisher}')).toBe('');
    expect(ueber('Verlag: ${vars.matches.0.volumeInfo.publisher}.')).toBe('Verlag: .');
  });

  it('bleibt stehen, wenn die Variable selbst fehlt — das ist ein Tippfehler', () => {
    expect(ueber('${vars.treffer.0.titel}')).toBe('${vars.treffer.0.titel}');
    expect(ueber('${vars.matches}')).not.toBe('');
  });

  it('ohne die Option bleibt alles, wie es war', () => {
    expect(resolveTokens('${vars.matches.0.volumeInfo.publisher}', kontext)).toBe(
      '${vars.matches.0.volumeInfo.publisher}'
    );
  });

  it('ein Ersatzwert nach | gewinnt weiterhin', () => {
    expect(ueber('${vars.matches.0.volumeInfo.publisher|unbekannt}')).toBe('unbekannt');
  });
});
