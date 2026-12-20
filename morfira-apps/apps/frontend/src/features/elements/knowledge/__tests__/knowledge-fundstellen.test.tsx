import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

import '../../../../lib/i18n.js';

import en from '../../../../locales/en.json';

/**
 * Knowledge expansion M2 (ADR 0341): the answer cites in the text, `[n]` leads to the section, and
 * 👎 with the right entry becomes a proposal on the source note.
 */

const { default: KnowledgeElement } = await import('../KnowledgeElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

const ANTWORT = {
  data: {
    reply: 'Eine Regiestunde kostet **55 €** [1]. Anfahrt laut Liste [2]. Unbekannt [7].',
    sources: [
      {
        ref: 1,
        title: 'Regiestunden',
        heading: 'Preise › Stundensatz',
        document_id: 'n1',
        uri: 'note://r',
      },
      { ref: 2, title: 'Preisliste.pdf', uri: 'file://p' },
    ],
  },
};

function kontext(): ContextTree {
  return {
    params: {},
    page: { PAGE_ID: 1, PAGE_NAME: 'Fragen', PAGE_SLUG: 'fragen', elements: {} },
    user: { USERNAME: 't' },
    app: { APP_ID: 1, APP_NAME: 'Wissen', APP_SLUG: 'wissen' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const setter = (proto: object) => Object.getOwnPropertyDescriptor(proto, 'value')!.set!;

async function tippe(feld: HTMLTextAreaElement, text: string) {
  await act(async () => {
    setter(HTMLTextAreaElement.prototype).call(feld, text);
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const knopf = (name: string) =>
  [...container.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name
  )!;

async function fragen(actionAnswer: unknown = {}) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
    String(url).includes('/actions/')
      ? new Response(JSON.stringify(actionAnswer), { status: 200 })
      : new Response(JSON.stringify(ANTWORT), { status: 200 })
  );
  vi.stubGlobal('fetch', fetchMock);
  const element = {
    id: 1,
    element_type: 'knowledge',
    ref_name: 'wissensfrage',
    config: {
      knowledgeBase: '@env/wissen-fragen',
      sourceLinkPrefix: '/${app.APP_SLUG}/notizen?note_id=',
      feedbackActionId: 42,
    },
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext(),
        children: createElement(KnowledgeElement, {
          element,
          initialData: [],
          appId: 1,
          pageId: 1,
        } as never),
      })
    )
  );
  await tippe(container.querySelector('textarea')!, 'Was kostet eine Regiestunde?');
  await act(async () => knopf(en.element.knowledge.ask).click());
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return fetchMock;
}

describe('knowledge: Fundstellen im Text', () => {
  it('rendert Markdown und macht [1] zum Link an den Abschnitt', async () => {
    await fragen();
    expect(container.querySelector('strong')?.textContent).toBe('55 €');
    const zitat = [...container.querySelectorAll('a')].find((a) => a.textContent === '[1]');
    expect(zitat?.getAttribute('href')).toBe('/wissen/notizen?note_id=n1&section=Stundensatz');
    expect(zitat?.getAttribute('title')).toBe('Regiestunden › Preise › Stundensatz');
  });

  it('nennt eine Datei-Quelle ohne Link und lässt unbekannte Nummern als Text', async () => {
    await fragen();
    const links = [...container.querySelectorAll('a')].map((a) => a.textContent);
    expect(links).not.toContain('[2]');
    expect(container.textContent).toContain('[2]');
    expect(container.textContent).toContain('Unbekannt [7]');
    const liste = container.querySelector(`ol[aria-label="${en.element.knowledge.sources}"]`);
    expect(liste?.textContent).toContain('[1] Regiestunden › Preise › Stundensatz');
    expect(liste?.textContent).toContain('[2] Preisliste.pdf');
  });
});

describe('knowledge: 👎 wird ein Vorschlag an der Belegnotiz', () => {
  it('schickt Korrektur und Fundstelle an die Aktion und meldet den Vorschlag', async () => {
    const fetchMock = await fragen({
      data: { vars: { rueckmeldung: { status: 201, body: { proposal: { id: 'p1' } } } } },
    });
    await act(async () => knopf(en.element.knowledge.feedbackDown).click());
    const [was, richtig] = [
      ...container.querySelectorAll('form textarea'),
    ] as HTMLTextAreaElement[];
    await tippe(was!, 'Der Satz ist veraltet');
    await tippe(richtig!, 'Seit 1. November: 58 €.');
    await act(async () => knopf(en.element.knowledge.feedbackSend).click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    const aufruf = fetchMock.mock.calls.find(([url]) => String(url).includes('/actions/42/run'));
    const params = JSON.parse(String((aufruf![1] as RequestInit).body)).params;
    expect(params).toMatchObject({
      rating: '-1',
      message_no: '0',
      setup: '@env/wissen-fragen',
      question: 'Was kostet eine Regiestunde?',
      comment: 'Der Satz ist veraltet',
      correction: 'Seit 1. November: 58 €.',
      document_id: 'n1',
      heading: 'Preise › Stundensatz',
    });
    expect(params.session_id).toMatch(/^apps-/);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      en.element.knowledge.feedbackProposal.replace('{{title}}', 'Regiestunden')
    );
  });

  it('👍 braucht keine Angaben und dankt', async () => {
    const fetchMock = await fragen({
      data: { vars: { rueckmeldung: { body: { proposal: null } } } },
    });
    await act(async () => knopf(en.element.knowledge.feedbackUp).click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const aufruf = fetchMock.mock.calls.find(([url]) => String(url).includes('/actions/42/run'));
    expect(JSON.parse(String((aufruf![1] as RequestInit).body)).params.rating).toBe('1');
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      en.element.knowledge.feedbackThanks
    );
  });
});
