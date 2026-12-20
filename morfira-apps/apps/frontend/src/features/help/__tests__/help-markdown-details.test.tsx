import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import HelpMarkdown, { splitDetails } from '../help-markdown.js';

/**
 * `<details>` deep dives of the help (ADR 0060): the marker convention is rendered as a native,
 * collapsed <details> element — without rehype-raw; other HTML stays text.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => r.render(node));
  return container;
}

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const DOC = [
  '# Tabelle (`table`)',
  '',
  'Ein Absatz davor.',
  '',
  '<details>',
  '<summary>Rezept: Bearbeiten-Flow</summary>',
  '',
  'Der **Body** der Vertiefung.',
  '',
  '</details>',
  '',
  'Ein Absatz danach.',
].join('\n');

describe('splitDetails', () => {
  it('trennt Markdown- und Details-Segmente an den Marker-Zeilen', () => {
    const segs = splitDetails(DOC);
    expect(segs.map((s) => s.kind)).toEqual(['md', 'details', 'md']);
    expect(segs[1]).toMatchObject({ title: 'Rezept: Bearbeiten-Flow' });
    expect(segs[1]!.body).toContain('**Body**');
  });

  it('lässt einen unvollständigen Block (ohne </details>) als Text stehen', () => {
    const segs = splitDetails('<details>\nnur Text, nie geschlossen');
    expect(segs).toEqual([{ kind: 'md', body: '<details>\nnur Text, nie geschlossen' }]);
  });
});

describe('HelpMarkdown mit Details', () => {
  it('rendert die Vertiefung als zugeklapptes natives <details> mit Summary-Titel', () => {
    const el = mount(createElement(HelpMarkdown, { content: DOC }));
    const details = el.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.open).toBe(false);
    expect(details!.querySelector('summary')!.textContent).toBe('Rezept: Bearbeiten-Flow');
    // The body is rendered as Markdown (strong), the surrounding text is preserved.
    expect(details!.querySelector('strong')!.textContent).toBe('Body');
    expect(el.textContent).toContain('Ein Absatz danach.');
  });

  it('öffnet die Vertiefung, wenn die In-Dokument-Suche im Inneren trifft', () => {
    const el = mount(createElement(HelpMarkdown, { content: DOC, query: 'body' }));
    expect(el.querySelector('details')!.open).toBe(true);
  });

  it('interpretiert kein sonstiges Inline-HTML (kein rehype-raw)', () => {
    const el = mount(createElement(HelpMarkdown, { content: 'Hallo <b>fett</b> <img src=x>' }));
    expect(el.querySelector('b')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
  });
});
