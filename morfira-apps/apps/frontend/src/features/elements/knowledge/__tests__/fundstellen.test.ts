// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { linkCitations, refOf, sectionOf, sourceHref, sourceLabel } from '../fundstellen.js';

/** Knowledge expansion M2 (ADR 0341): the `[n]` of an answer leads to the cited section. */

describe('linkCitations', () => {
  const refs = new Set([1, 2]);

  it('macht bekannte Zitate zu Links und lässt unbekannte als Text', () => {
    expect(linkCitations('Satz [1]. Mehr [3].', refs)).toBe(
      'Satz [\\[1\\]](#fundstelle-1). Mehr [3].'
    );
  });

  it('löst Sammelzitate einzeln auf', () => {
    expect(linkCitations('Beides [1, 2].', refs)).toBe(
      'Beides [\\[1\\]](#fundstelle-1)[\\[2\\]](#fundstelle-2).'
    );
    // An unknown part stays next to it as text, instead of linking into nothing.
    expect(linkCitations('[2; 9]', refs)).toBe('[\\[2\\]](#fundstelle-2)\\[9\\]');
  });

  it('fasst Markdown-Links, Referenzen und Code nicht an', () => {
    expect(linkCitations('[1](https://x.de) und [1]: def', refs)).toBe(
      '[1](https://x.de) und [1]: def'
    );
    expect(linkCitations('`a[1]` und\n```\nb[2]\n```\n[1]', refs)).toBe(
      '`a[1]` und\n```\nb[2]\n```\n[\\[1\\]](#fundstelle-1)'
    );
  });

  it('ändert ohne Fundstellen nichts', () => {
    expect(linkCitations('Satz [1].', new Set())).toBe('Satz [1].');
  });
});

describe('sourceHref — Ziel einer Fundstelle', () => {
  const prefix = '/wissen/notizen?note_id=';

  it('hängt den Abschnitt als section= an', () => {
    expect(sourceHref(prefix, { document_id: 'n1', heading: 'Abrechnung › Regie & Co' })).toBe(
      '/wissen/notizen?note_id=n1&section=Regie%20%26%20Co'
    );
    expect(sourceHref('/n/', { document_id: 'n1', heading: 'Teil' })).toBe('/n/n1?section=Teil');
  });

  it('führt ohne Abschnitt an die Notiz und ohne Notiz nirgendwohin', () => {
    expect(sourceHref(prefix, { document_id: 'n1' })).toBe('/wissen/notizen?note_id=n1');
    expect(sourceHref(prefix, { title: 'Datei.pdf' })).toBeNull();
    expect(sourceHref('', { document_id: 'n1' })).toBeNull();
  });
});

describe('Nummer, Abschnitt, Beschriftung', () => {
  it('nimmt die Nummer von Core, sonst die Position', () => {
    expect(refOf({ ref: 4 }, 0)).toBe(4);
    expect(refOf({}, 2)).toBe(3);
  });

  it('springt an die letzte Überschrift des Pfads', () => {
    expect(sectionOf('A › B › C')).toBe('C');
    expect(sectionOf(undefined)).toBe('');
  });

  it('beschriftet mit Titel und Abschnitt', () => {
    expect(sourceLabel({ title: 'Handbuch', heading: 'Urlaub' })).toBe('Handbuch › Urlaub');
    expect(sourceLabel({ uri: 'file://x' })).toBe('file://x');
    // The first heading is often the title — it then appears only once.
    expect(sourceLabel({ title: 'Regie', heading: 'Regie › Stundensatz' })).toBe(
      'Regie › Stundensatz'
    );
    expect(sourceLabel({ title: 'Regie', heading: 'Regie' })).toBe('Regie');
  });
});
