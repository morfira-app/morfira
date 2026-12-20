// ADR 0523 (N5): a link to the web carries exactly one hint ↗ in the editor — even with markup in
// the link text that could split the link into several pieces. The hint hangs on CSS at
// `.cm-lp-link[data-href^="http"]`; so what is counted are the elements that carry it.
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@uiw/react-codemirror';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EXTERN_HINWEIS, livePreview } from '../live-preview.js';

function ansicht(doc: string, opts: Parameters<typeof livePreview>[0] = {}) {
  const state = EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [markdown({ base: markdownLanguage }), livePreview(opts)],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state, parent });
  return view;
}

const traeger = (view: EditorView) =>
  [...view.contentDOM.querySelectorAll('.cm-lp-link[data-href]')].map((e) =>
    e.getAttribute('data-href')
  );

describe('Hinweis an externen Links (ADR 0523)', () => {
  it('ein Link mit fettem Wort trägt den Hinweis einmal', () => {
    const view = ansicht(
      'Siehe [die **wichtige** Seite](https://example.org/a) hier.\n\nZweite Zeile'
    );
    expect(traeger(view).filter((h) => h?.startsWith('http'))).toHaveLength(1);
    view.destroy();
  });

  it('nackte Adresse und mailto: — nur der Netz-Link trägt ihn', () => {
    const view = ansicht(
      'Mehr unter https://example.org/b und [Post](mailto:a@example.org).\n\nZweite Zeile',
      { reading: true }
    );
    const hrefs = traeger(view);
    expect(hrefs.filter((h) => h?.startsWith('http'))).toHaveLength(1);
    expect(hrefs).toContain('mailto:a@example.org');
    view.destroy();
  });

  it('verlangt die Text-Darstellung, damit Chrome unter Linux kein Emoji zeichnet', () => {
    expect(EXTERN_HINWEIS).toBe('"\\2197\\FE0E"');
  });
});
