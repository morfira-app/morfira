// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { mentionLink, unlinkedMentions } from '../mention-suggest.js';

const TITEL = ['Dach Meier', 'Dach Meier Anbau', 'Kundenstamm', 'IT', 'Prüfseite'];

describe('unverlinkte Erwähnungen', () => {
  it('findet Titel im Fließtext, den längsten zuerst, ohne Groß-/Kleinschreibung', () => {
    const zeile = 'Beim dach meier anbau fehlt der Kundenstamm.';
    expect(unlinkedMentions(zeile, TITEL).map((m) => [zeile.slice(m.from, m.to), m.title])).toEqual([
      ['dach meier anbau', 'Dach Meier Anbau'],
      ['Kundenstamm', 'Kundenstamm'],
    ]);
  });
  it('nichts in Verweisen, Links, Code und Adressen', () => {
    expect(unlinkedMentions('[[Dach Meier]] und `Kundenstamm` und [Kundenstamm](https://x.de/Kundenstamm)', TITEL)).toEqual([]);
    expect(unlinkedMentions('siehe https://wiki.local/Kundenstamm', TITEL)).toEqual([]);
  });
  it('nur ganze Wörter, keine kurzen Titel, nicht die eigene Seite', () => {
    expect(unlinkedMentions('Kundenstammdaten und IT', TITEL)).toEqual([]);
    expect(unlinkedMentions('Diese Prüfseite hier', TITEL, 'Prüfseite')).toEqual([]);
  });
  it('der Verweis behält die Schreibweise im Text als Alias', () => {
    expect(mentionLink('Kundenstamm', 'Kundenstamm')).toBe('[[Kundenstamm]]');
    expect(mentionLink('kundenstamm', 'Kundenstamm')).toBe('[[Kundenstamm|kundenstamm]]');
  });
});
