import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

// i18n as in confirm-dialog.test.tsx: default language en.
import '../../../../lib/i18n.js';
import { useRegionalStore } from '../../../../lib/format-locale.js';

/**
 * ADR 0225 — the note editor on the rendered element, not only on its helper functions
 * (lesson from ADR 0197: a test of the action path does not prove the wiring in the element).
 * The texts come from `en.json` (the test environment loads i18n in English).
 */
import en from '../../../../locales/en.json';

const T = en.noteEditor;

const navigateMock = vi.fn();
const runMock = vi.fn();
const postFileMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', async (original) => {
  const mod = await original<typeof import('../../../../lib/api-client.js')>();
  return {
    ...mod,
    api: {
      ...mod.api,
      postFile: (...a: unknown[]) => postFileMock(...a),
      post: (...a: unknown[]) => postMock(...a),
    },
  };
});
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateMock }));
vi.mock('../../element-action.js', async (original) => ({
  ...(await original<typeof import('../../element-action.js')>()),
  runElementServerActionDetailed: (...args: unknown[]) => runMock(...args),
}));

const { default: NoteEditorElement } = await import('../NoteEditorElement.js');
const { PageContextProvider } = await import('../../../page-context/PageContextProvider.js');

const NOTIZ = {
  id: 'n1',
  title: 'Kundenprojekt',
  folder: 'Testlauf/Kunden',
  visibility: 'private',
  version: 3,
  body_md: '---\nstatus: offen\n---\n# Kundenprojekt\n\nSiehe [[Ziel]] und [[Fehlt]].',
};

function kontext(params: Record<string, string>): ContextTree {
  return {
    params,
    page: { PAGE_ID: 1, PAGE_NAME: 'Notizen', PAGE_SLUG: 'notizen', elements: {} },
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
  // jsdom does not measure text areas — CodeMirror asks for that when drawing.
  const leer = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = leer as never;
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as never;
});
afterEach(() => {
  // Unmounting writes out a pending automatic save — give it an answer if the test set none.
  if (!runMock.getMockImplementation()) runMock.mockResolvedValue({ ok: true, vars: {} });
  act(() => root.unmount());
  container.remove();
  navigateMock.mockReset();
  runMock.mockReset();
  postFileMock.mockReset();
  postMock.mockReset();
  vi.useRealTimers();
});

async function rendere(
  config: Record<string, unknown> = {},
  params: Record<string, string> = { note_id: 'n1' },
  notiz: Record<string, unknown> = NOTIZ
) {
  const element = {
    id: 6,
    element_type: 'note-editor',
    ref_name: 'editor',
    config: {
      valueField: 'body_md',
      idField: 'id',
      versionField: 'version',
      saveActionId: 7,
      saveDebounceMs: 2000,
      preview: true,
      titleField: 'title',
      metaFields: 'folder',
      privateField: 'visibility',
      ...config,
    },
    data_source: null,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext(params),
        children: createElement(NoteEditorElement, {
          element,
          initialData: [notiz],
          appId: 1,
          pageId: 1,
        } as never),
      })
    )
  );
  // Editor and preview are loaded lazily — wait until both are there (under load this takes a while).
  await vi.waitFor(
    () => {
      if (!container.querySelector('.cm-editor') || !container.querySelector('.leading-relaxed')) {
        throw new Error('Editor/Vorschau noch nicht geladen');
      }
    },
    { timeout: 10000, interval: 20 }
  );
  return container;
}

const knopf = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

describe('note-editor: Kopf und Vorschau', () => {
  it('zeigt Titel, Ordner und „privat" über dem Editor', async () => {
    const c = await rendere();
    expect(c.textContent).toContain('Kundenprojekt');
    expect(c.textContent).toContain('Testlauf/Kunden');
    expect(c.textContent).toContain(T.private);
  });

  it('zeigt den YAML-Kopf als Eigenschaften, nicht als Überschrift', async () => {
    const c = await rendere();
    const dl = c.querySelector(`dl[aria-label="${T.properties}"]`);
    expect(dl?.textContent).toContain('status');
    expect(dl?.textContent).toContain('offen');
    expect([...c.querySelectorAll('h1, h2')].some((h) => h.textContent?.includes('status'))).toBe(
      false
    );
  });
});

describe('note-editor: Speichern', () => {
  it('meldet „gespeichert, Suche folgt", wenn Core index_error zurückgibt', async () => {
    runMock.mockResolvedValue({
      ok: true,
      vars: { notiz: { body: { version: 4, index_error: 'embedder down' } } },
    });
    const c = await rendere();
    await act(async () => knopf(c, T.save)!.click());
    expect(c.querySelector('[role="status"]')?.textContent).toBe(T.savedPending);
    // ADR 0227: the editor shows its state itself — the run stays silent.
    expect((runMock.mock.calls[0]![1] as { quiet?: boolean }).quiet).toBe(true);
  });

  it('ein Klick auf Speichern ersetzt das anstehende automatische Speichern', async () => {
    runMock.mockResolvedValue({ ok: true, vars: { notiz: { body: { version: 4 } } } });
    const c = await rendere();
    vi.useFakeTimers();
    const view = c.querySelector('.cm-content') as HTMLElement;
    expect(view).not.toBeNull();
    // Typing through CodeMirror's own interface — triggers onChange like an input.
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    await act(async () => {
      ed.dispatch({ changes: { from: ed.state.doc.length, insert: ' Nachtrag' } });
    });
    await act(async () => knopf(c, T.save)!.click());
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(runMock).toHaveBeenCalledTimes(1);
  });
});

describe('note-editor: leaving with unsaved text', () => {
  it('writes out a pending automatic save when the editor goes away', async () => {
    runMock.mockResolvedValue({ ok: true, vars: { notiz: { body: { version: 4 } } } });
    const c = await rendere();
    vi.useFakeTimers();
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    await act(async () => {
      ed.dispatch({ changes: { from: ed.state.doc.length, insert: ' letzte Sekunden' } });
    });
    expect(runMock).not.toHaveBeenCalled();

    // Leave before the 2 s debounce ran out.
    act(() => root.unmount());
    root = createRoot(container); // afterEach unmounts again

    expect(runMock).toHaveBeenCalledTimes(1);
    const params = (runMock.mock.calls[0]![1] as { extraParams: Record<string, string> })
      .extraParams;
    expect(params['body_md']).toContain('letzte Sekunden');
  });
});

describe('note-editor: Anhänge (ADR 0226)', () => {
  async function waehle(c: HTMLElement, file: File) {
    const input = c.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('lädt die Datei an die Notiz hoch und setzt den Verweis in den Text', async () => {
    runMock.mockResolvedValue({ ok: true, vars: { notiz: { body: { version: 4 } } } });
    postFileMock.mockResolvedValue({ data: { filename: 'plan.pdf' } });
    const c = await rendere({ attachmentConnector: 'core-notes' });
    expect(knopf(c, T.attach)).toBeDefined();
    await waehle(c, new File(['%PDF'], 'plan.pdf', { type: 'application/pdf' }));
    const [url, file] = postFileMock.mock.calls[0]!;
    expect(url).toBe(
      '/api/apps/1/knowledge/notes/n1/attachments?connector=core-notes&filename=plan.pdf'
    );
    expect((file as File).name).toBe('plan.pdf');
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    expect(ed.state.doc.toString()).toContain('![[plan.pdf]]');
  });

  it('zeigt einen gescheiterten Upload und lässt den Text unberührt', async () => {
    postFileMock.mockRejectedValue(new Error("Attachments do not accept 'x/y'"));
    const c = await rendere({ attachmentConnector: 'core-notes' });
    await waehle(c, new File(['x'], 'boese.exe', { type: 'x/y' }));
    expect(c.querySelector('[role="alert"]')?.textContent).toContain("do not accept 'x/y'");
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    expect(ed.state.doc.toString()).not.toContain('![[');
  });

  it('bietet keinen Anhang an, wenn kein Connector konfiguriert ist', async () => {
    const c = await rendere();
    expect(knopf(c, T.attach)).toBeUndefined();
  });
});

describe('note-editor: Formatierungsleiste (Wissen-Ausbau M12)', () => {
  const TB = en.markdownToolbar;
  const leiste = (c: HTMLElement) => c.querySelector(`[role="toolbar"][aria-label="${TB.label}"]`);

  it('macht die Auswahl fett und speichert danach wie beim Tippen', async () => {
    runMock.mockResolvedValue({ ok: true, vars: { notiz: { body: { version: 4 } } } });
    const c = await rendere();
    expect(leiste(c)).not.toBeNull();
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    const start = ed.state.doc.toString().indexOf('Siehe');
    await act(async () => {
      ed.dispatch({ selection: { anchor: start, head: start + 'Siehe'.length } });
    });
    const fett = c.querySelector(`button[aria-label="${TB.bold}"]`) as HTMLButtonElement;
    await act(async () => fett.click());
    expect(ed.state.doc.toString()).toContain('**Siehe** [[Ziel]]');
    expect(c.querySelector('[role="status"]')?.textContent).toBe(T.unsaved);
  });

  it('lässt sich abschalten und fehlt im Nur-Lesen-Modus', async () => {
    const aus = await rendere({ toolbar: false });
    expect(leiste(aus)).toBeNull();
    act(() => root.unmount());
    container.remove();
    const lesen = await rendere({ readOnly: true });
    expect(leiste(lesen)).toBeNull();
  });
});

describe('note-editor: Sprung an den Abschnitt (Wissen-Ausbau M2)', () => {
  const MIT_ABSCHNITTEN = {
    ...NOTIZ,
    body_md: '# Preise\n\nText\n\n## Anfahrt\n\n30 €\n\n## Stundensatz\n\n55 €\n',
  };

  it('setzt mit ?section= den Cursor an die Überschrift und markiert sie in der Vorschau', async () => {
    const c = await rendere({}, { note_id: 'n1', section: 'Stundensatz' }, MIT_ABSCHNITTEN);
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    await vi.waitFor(() => {
      expect(ed.state.doc.lineAt(ed.state.selection.main.head).text).toBe('## Stundensatz');
    });
    const ziel = c.querySelector('[data-sprungziel]');
    expect(ziel?.tagName).toBe('H2');
    expect(ziel?.textContent).toBe('Stundensatz');
  });

  it('bleibt ohne Treffer am Anfang', async () => {
    const c = await rendere({}, { note_id: 'n1', section: 'Gibt es nicht' }, MIT_ABSCHNITTEN);
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    expect(ed.state.selection.main.head).toBe(0);
    expect(c.querySelector('[data-sprungziel]')).toBeNull();
  });
});

describe('note-editor: KI-Hilfe (Wissen-Ausbau M6)', () => {
  const MIT_TEXT = { ...NOTIZ, body_md: '# Preise\n\nDie stunde kostet 55 euro.\n' };

  it('zeigt das Menü nur mit Speicher-Aktion, eingeschaltet und nicht im Lesemodus', async () => {
    let c = await rendere({}, { note_id: 'n1' }, MIT_TEXT);
    expect(knopf(c, T.assist)).toBeUndefined();
    act(() => root.unmount());
    container.remove();
    c = await rendere({ aiAssist: true, readOnly: true }, { note_id: 'n1' }, MIT_TEXT);
    await new Promise((r) => setTimeout(r, 50));
    expect(knopf(c, T.assist)).toBeUndefined();
  });

  it('schickt Element und Text, zeigt den Vergleich und setzt erst mit „Übernehmen" ein', async () => {
    postMock.mockResolvedValue({
      data: { text: '# Preise\n\nEine Stunde kostet 55 €.\n', lost: [] },
    });
    const c = await rendere({ aiAssist: true }, { note_id: 'n1' }, MIT_TEXT);
    await vi.waitFor(() => expect(knopf(c, T.assist)).toBeDefined());
    await act(async () => knopf(c, T.assist)!.click());
    await act(async () => knopf(c, T.assistMode_smooth)!.click());
    const [pfad, body] = postMock.mock.calls[0]!;
    expect(pfad).toBe('/api/apps/1/ai/note-assist');
    expect(body).toEqual({ pageId: 1, elementId: 6, mode: 'smooth', text: MIT_TEXT.body_md });

    const dialog = c.ownerDocument.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Eine Stunde kostet 55 €.');
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    expect(ed.state.doc.toString()).toBe(MIT_TEXT.body_md); // nothing inserted yet
    await act(async () => knopf(dialog as HTMLElement, T.assistAccept)!.click());
    expect(ed.state.doc.toString()).toBe('# Preise\n\nEine Stunde kostet 55 €.\n');
  });

  it('übernommener Text kennzeichnet die Notiz: Etikett sofort, Merkmal im nächsten Speichern, danach nicht mehr (ADR 0619)', async () => {
    postMock.mockResolvedValue({
      data: { text: '# Preise\n\nEine Stunde kostet 55 €.\n', lost: [] },
    });
    runMock.mockResolvedValue({ ok: true, vars: { notiz: { body: { version: 4 } } } });
    const c = await rendere({ aiAssist: true }, { note_id: 'n1' }, MIT_TEXT);
    expect(c.querySelector('[data-testid="note-ai-assisted"]')).toBeNull();
    await vi.waitFor(() => expect(knopf(c, T.assist)).toBeDefined());
    await act(async () => knopf(c, T.assist)!.click());
    await act(async () => knopf(c, T.assistMode_smooth)!.click());
    const dialog = c.ownerDocument.querySelector('[role="dialog"]')!;
    await act(async () => knopf(dialog as HTMLElement, T.assistAccept)!.click());
    expect(c.querySelector('[data-testid="note-ai-assisted"]')).not.toBeNull();

    runMock.mockClear();
    await act(async () => knopf(c, T.save)!.click());
    const erstes = runMock.mock.calls[0]![1] as { extraParams: Record<string, string> };
    expect(erstes.extraParams['ai_assisted']).toBe('true');

    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    await act(async () => {
      ed.dispatch({ changes: { from: ed.state.doc.length, insert: 'Von Hand.' } });
    });
    await act(async () => knopf(c, T.save)!.click());
    const zweites = runMock.mock.calls.at(-1)![1] as { extraParams: Record<string, string> };
    expect(zweites.extraParams['ai_assisted']).toBeUndefined();
    expect(c.querySelector('[data-testid="note-ai-assisted"]')).not.toBeNull();
  });

  it('zeigt das Etikett an einer Notiz, die es schon trägt', async () => {
    const c = await rendere({}, { note_id: 'n1' }, { ...MIT_TEXT, ai_assisted: true });
    expect(c.querySelector('[data-testid="note-ai-assisted"]')?.textContent).toBe(T.aiAssisted);
  });

  it('warnt, wenn der Vorschlag Verweise verliert', async () => {
    postMock.mockResolvedValue({ data: { text: 'Kurz.', lost: ['[[Preisliste]]'] } });
    const c = await rendere({ aiAssist: true }, { note_id: 'n1' }, MIT_TEXT);
    await vi.waitFor(() => expect(knopf(c, T.assist)).toBeDefined());
    await act(async () => knopf(c, T.assist)!.click());
    await act(async () => knopf(c, T.assistMode_shorten)!.click());
    const warnung = c.ownerDocument.querySelector('[role="dialog"] [role="alert"]');
    expect(warnung?.textContent).toContain('[[Preisliste]]');
  });
});

describe('note-editor: Vervollständigen (Wissen-Ausbau M8b)', () => {
  const MIT_TEXT = { ...NOTIZ, body_md: '# Anfahrt\n\nWir berechnen die Anfahrt pauschal.\n' };

  it('bietet „Vervollständigen" nur mit Vorschlags-Aktion an', async () => {
    const c = await rendere({ aiAssist: true }, { note_id: 'n1' }, MIT_TEXT);
    await vi.waitFor(() => expect(knopf(c, T.assist)).toBeDefined());
    await act(async () => knopf(c, T.assist)!.click());
    expect(knopf(c, T.complete)).toBeUndefined();
  });

  it('fragt, nimmt die Antworten und reicht alles als Vorschlag ein — der Text bleibt, wie er ist', async () => {
    // The date comes out in the format of language + region (ADR 0590): `en` + `DE` → dd/mm/yyyy.
    useRegionalStore.getState().setRegional({ region: 'DE' });
    postMock.mockResolvedValue({
      data: { text: '- Wie hoch ist die Pauschale?\n- Gilt sie auch am Wochenende?', lost: [] },
    });
    runMock.mockResolvedValue({ ok: true, vars: {} });
    const c = await rendere({ aiAssist: true, proposeActionId: 8 }, { note_id: 'n1' }, MIT_TEXT);
    await vi.waitFor(() => expect(knopf(c, T.assist)).toBeDefined());
    await act(async () => knopf(c, T.assist)!.click());
    await act(async () => knopf(c, T.complete)!.click());
    // The question is about the whole note, via the action “Was fehlt?” (what is missing?).
    expect(postMock.mock.calls[0]![1]).toEqual({
      pageId: 1,
      elementId: 6,
      mode: 'gaps',
      text: MIT_TEXT.body_md,
    });
    const dialog = c.ownerDocument.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('Wie hoch ist die Pauschale?');
    expect(knopf(dialog, T.completeSubmit)!.disabled).toBe(true);
    const feld = dialog.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        feld,
        '35 € je Einsatz.'
      );
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => knopf(dialog, T.completeSubmit)!.click());
    const [aktion, deps] = runMock.mock.calls.at(-1)! as [
      number,
      { extraParams: Record<string, string> },
    ];
    expect(aktion).toBe(8);
    expect(deps.extraParams['id']).toBe('n1');
    expect(deps.extraParams['base_version']).toBe('3');
    expect(deps.extraParams['reason']).toBe('Completed in conversation: one question answered.');
    expect(deps.extraParams['body_md']).toMatch(
      /^# Anfahrt\n\nWir berechnen die Anfahrt pauschal\.\n\n## Nachgefragt \(\d\d\/\d\d\/\d{4}\)\n\n\*\*Wie hoch ist die Pauschale\?\*\*\n35 € je Einsatz\.\n$/
    );
    // The unanswered question is dropped, and the editor still holds the old text.
    expect(deps.extraParams['body_md']).not.toContain('Wochenende');
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    expect(ed.state.doc.toString()).toBe(MIT_TEXT.body_md);
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="status"]')?.textContent).toContain(
        'Proposal with one answer'
      )
    );
  });

  it('sichert Ungespeichertes vor dem Vorschlag — der Vorschlag setzt auf der gespeicherten Fassung auf', async () => {
    postMock.mockResolvedValue({ data: { text: '- Wie hoch ist die Pauschale?', lost: [] } });
    runMock.mockResolvedValue({ ok: true, vars: { notiz: { version: 4 } } });
    const c = await rendere(
      { aiAssist: true, proposeActionId: 8, saveDebounceMs: 0 },
      { note_id: 'n1' },
      MIT_TEXT
    );
    const { EditorView } = await import('@uiw/react-codemirror');
    const ed = EditorView.findFromDOM(c.querySelector('.cm-editor') as HTMLElement)!;
    await act(async () =>
      ed.dispatch({ changes: { from: ed.state.doc.length, insert: 'Neu.\n' } })
    );
    await vi.waitFor(() => expect(knopf(c, T.assist)).toBeDefined());
    await act(async () => knopf(c, T.assist)!.click());
    await act(async () => knopf(c, T.complete)!.click());
    const dialog = c.ownerDocument.querySelector('[role="dialog"]') as HTMLElement;
    const feld = dialog.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        feld,
        '35 €'
      );
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => knopf(dialog, T.completeSubmit)!.click());
    const aufrufe = runMock.mock.calls.map((call) => call[0]);
    expect(aufrufe).toEqual([7, 8]);
    const deps = runMock.mock.calls[1]![1] as { extraParams: Record<string, string> };
    expect(deps.extraParams['base_version']).toBe('4');
    expect(deps.extraParams['body_md']).toContain('Neu.');
  });
});
