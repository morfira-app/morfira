import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { PageContextState } from '../features/page-context/page-context-state.js';
import { TypedEventBus } from '../features/page-context/event-bus.js';
import { highlightTerms, formatCell } from '../features/elements/table/formatters.js';
import { resolveActionForRow } from '../features/elements/table/table-actions.js';

/**
 * ADR 0197 — input, success, empty state: three building blocks that the Knowledge app lacked.
 *
 * Measured on the instance (2026-10-02): Enter did nothing in search and quick capture, the field
 * stayed filled after “Anhängen” (append; a second click appended the same text once more), and after
 * “Anlegen” (create) you were left facing the empty editor instead of landing in the new note.
 */

const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock } }));
let aktuellerKontext: PageContextState | null = null;
vi.mock('../features/page-context/use-page-context.js', () => ({
  usePageContext: () => aktuellerKontext,
}));
const navigateSpy = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigateSpy }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('../features/page-viewer/reload-context.js', () => ({
  useReloadContext: () => ({ triggerReload: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function zeige(node: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  act(() => createRoot(host).render(node));
  return host;
}

/** Sets the value like an input in the browser — React listens to the native `input` event. */
function tippe(feld: HTMLInputElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(feld, wert);
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const { executeElementAction, resolveResultTokens } =
  await import('../features/elements/element-action.js');

function kontext() {
  const bus = new TypedEventBus();
  const emit = vi.spyOn(bus, 'emit');
  const ctx = {
    bus,
    resolve: (s: string) => s.replace('${app.APP_SLUG}', 'wissen'),
    register: vi.fn(),
    unregister: vi.fn(),
    subscribe: () => () => {},
    subscribeAny: () => () => {},
    getTree: () => ({
      app: { APP_ID: 1 },
      page: { PAGE_ID: 1, elements: {} },
      params: {},
      flow: {},
    }),
  } as unknown as PageContextState;
  return { ctx, emit };
}

beforeEach(() => postMock.mockReset());

describe('resolveResultTokens', () => {
  it('liest Punkt-Pfade aus den Variablen des Laufs', () => {
    const vars = { notiz: { status: 201, body: { id: 'a b' } } };
    expect(resolveResultTokens('?note_id=${result.notiz.body.id}', vars)).toBe('?note_id=a%20b');
  });

  it('lässt Unbekanntes und Objekte stehen — ein halbes Ziel ist kein Ziel', () => {
    expect(resolveResultTokens('${result.fehlt.id}', {})).toBe('${result.fehlt.id}');
    expect(resolveResultTokens('${result.notiz}', { notiz: { id: 1 } })).toBe('${result.notiz}');
  });
});

describe('run_action: successUrl und clearRefs', () => {
  it('springt nach Erfolg ins Ziel und leert die genannten Felder', async () => {
    postMock.mockResolvedValue({
      data: { runId: 1, status: 'success', events: [], vars: { notiz: { body: { id: 'n1' } } } },
    });
    const { ctx, emit } = kontext();
    const navigate = vi.fn();
    await executeElementAction(
      {
        type: 'run_action',
        actionId: 7,
        clearRefs: 'neuer_titel',
        successUrl: '/${app.APP_SLUG}/notizen?note_id=${result.notiz.body.id}',
      },
      { ctx, navigate, source: 'neu_button' }
    );
    expect(navigate).toHaveBeenCalledWith({ to: '/wissen/notizen?note_id=n1' });
    expect(emit).toHaveBeenCalledWith('element:clear', {
      refs: ['neuer_titel'],
      source: 'neu_button',
    });
  });

  it('tut nach einem gescheiterten Lauf beides nicht', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'error', error: 'x', events: [] } });
    const { ctx, emit } = kontext();
    const navigate = vi.fn();
    await executeElementAction(
      { type: 'run_action', actionId: 7, clearRefs: ['a'], successUrl: '/x' },
      { ctx, navigate }
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(emit.mock.calls.some(([k]) => k === 'element:clear')).toBe(false);
  });

  it('navigiert nicht, wenn das Ziel unvollständig bleibt', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'success', events: [], vars: {} } });
    const { ctx } = kontext();
    const navigate = vi.fn();
    await executeElementAction(
      { type: 'run_action', actionId: 7, successUrl: '?note_id=${result.notiz.id}' },
      { ctx, navigate }
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it('Zeilenaktionen reichen beides durch, ${row.…} im Ziel aufgelöst', () => {
    const { action } = resolveActionForRow(
      { type: 'run_action', actionId: 7, clearRefs: ['a'], successUrl: '?von=${row.id}' },
      { id: 4 }
    );
    expect(action.clearRefs).toEqual(['a']);
    expect(action.successUrl).toBe('?von=4');
  });
});

describe('Eingabefeld: Enter und Leeren', () => {
  it('Enter meldet element:submit an den Knopf aus submitRef; element:clear leert das Feld', async () => {
    const { ctx, emit } = kontext();
    aktuellerKontext = ctx;
    const { default: TextInputElement } =
      await import('../features/elements/input/TextInputElement.js');
    const element = {
      id: 1,
      element_type: 'input',
      ref_name: 'erfassung',
      config: { placeholder: 'Notiz', submitRef: 'erfassen_button' },
    };
    const host = zeige(<TextInputElement element={element as never} initialData={[]} appId={1} pageId={1} />);
    const feld = host.querySelector('input') as HTMLInputElement;
    tippe(feld, 'Anruf Meier');
    act(() => {
      feld.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(emit).toHaveBeenCalledWith('element:submit', {
      refName: 'erfassen_button',
      source: 'erfassung',
    });

    act(() => ctx.bus.emit('element:clear', { refs: ['erfassung'] }));
    expect(feld.value).toBe('');
    expect(ctx.register).toHaveBeenLastCalledWith('erfassung', { value: '', _type: 'text' });
  });

  it('zeigt einen Wert, den eine Aktion über resultMappings hineinschreibt (Seite „Bücher")', async () => {
    // The button puts the result into the page context and reports `action:vars-applied`. Before, the
    // value stood there — and the field stayed empty: “Daten laden” (load data) could not fill a form.
    const { ctx } = kontext();
    const werte: Record<string, { value: unknown }> = {};
    ctx.getTree = () =>
      ({ app: { APP_ID: 1 }, page: { PAGE_ID: 1, elements: werte }, params: {}, flow: {} }) as never;
    aktuellerKontext = ctx;
    const { default: TextInputElement } =
      await import('../features/elements/input/TextInputElement.js');
    const element = { id: 2, element_type: 'input', ref_name: 'titel', config: {} };
    const host = zeige(<TextInputElement element={element as never} initialData={[]} appId={1} pageId={1} />);
    const feld = host.querySelector('input') as HTMLInputElement;

    werte['titel'] = { value: 'Momo' };
    act(() => ctx.bus.emit('action:vars-applied', { refs: ['titel'] }));
    expect(feld.value).toBe('Momo');
    expect(ctx.register).toHaveBeenLastCalledWith('titel', { value: 'Momo', _type: 'text' });

    // Another field of the message leaves this one alone; a missing value empties it, instead of “undefined”.
    werte['titel'] = { value: 'Falsch' };
    act(() => ctx.bus.emit('action:vars-applied', { refs: ['autor'] }));
    expect(feld.value).toBe('Momo');
    delete werte['titel'];
    act(() => ctx.bus.emit('action:vars-applied', { refs: ['titel'] }));
    expect(feld.value).toBe('');
  });
});

describe('Knopf', () => {
  it('reicht clearRefs und successUrl vom Knopf an die Aktion weiter', async () => {
    // The gap that the browser acceptance found: the action path could do both, but the button passed on only
    // `reloadRefs` — fields stayed filled, and after creating, the old note stayed open.
    postMock.mockResolvedValue({
      data: { runId: 1, status: 'success', events: [], vars: { notiz: { body: { id: 'n9' } } } },
    });
    const { ctx, emit } = kontext();
    aktuellerKontext = ctx;
    navigateSpy.mockClear();
    const { default: ButtonElement } = await import('../features/elements/button/ButtonElement.js');
    const element = {
      id: 5,
      element_type: 'button',
      ref_name: 'neu_button',
      config: {
        label: 'Anlegen',
        action: { type: 'run_action', actionId: 7 },
        clearRefs: ['neuer_titel'],
        successUrl: '/wissen/notizen?note_id=${result.notiz.body.id}',
      },
    };
    const host = zeige(<ButtonElement element={element as never} initialData={[]} appId={1} pageId={1} />);
    await act(async () => (host.querySelector('button') as HTMLButtonElement).click());
    expect(emit).toHaveBeenCalledWith('element:clear', {
      refs: ['neuer_titel'],
      source: 'neu_button',
    });
    expect(navigateSpy).toHaveBeenCalledWith({ to: '/wissen/notizen?note_id=n9' });
  });

  it('löst bei element:submit für seinen ref_name aus, sonst nicht', async () => {
    const { ctx, emit } = kontext();
    aktuellerKontext = ctx;
    const { default: ButtonElement } = await import('../features/elements/button/ButtonElement.js');
    const element = {
      id: 2,
      element_type: 'button',
      ref_name: 'erfassen_button',
      config: { label: 'Anhängen', action: { type: 'emit_event', eventName: 'angehaengt' } },
    };
    zeige(<ButtonElement element={element as never} initialData={[]} appId={1} pageId={1} />);
    const geklickt = () =>
      emit.mock.calls.filter(
        ([k, e]) => k === 'custom' && (e as { name?: string }).name === 'angehaengt'
      );

    act(() => ctx.bus.emit('element:submit', { refName: 'anderer_knopf' }));
    expect(geklickt()).toHaveLength(0);
    await act(async () => ctx.bus.emit('element:submit', { refName: 'erfassen_button' }));
    expect(geklickt()).toHaveLength(1);
  });

  it('schickt mit payloadRef den Wert eines Elements als Nutzlast mit', async () => {
    const { ctx, emit } = kontext();
    (ctx as unknown as { getTree: () => unknown }).getTree = () => ({
      app: { APP_ID: 1 },
      page: { PAGE_ID: 1, elements: { editor: { value: { id: 'n1', title: 'Marketing' } } } },
      params: {},
      flow: {},
    });
    aktuellerKontext = ctx;
    const { default: ButtonElement } = await import('../features/elements/button/ButtonElement.js');
    const element = {
      id: 4,
      element_type: 'button',
      ref_name: 'eigenschaften',
      config: {
        label: 'Eigenschaften',
        payloadRef: 'editor',
        action: { type: 'emit_event', eventName: 'notiz-eigenschaften' },
      },
    };
    const host = zeige(<ButtonElement element={element as never} initialData={[]} appId={1} pageId={1} />);
    await act(async () => (host.querySelector('button') as HTMLButtonElement).click());
    expect(emit).toHaveBeenCalledWith('custom', {
      name: 'notiz-eigenschaften',
      payload: { id: 'n1', title: 'Marketing' },
      source: 'eigenschaften',
    });
  });

  it('löst Tokens im Rückfragetext auf', async () => {
    const { ctx } = kontext();
    (ctx as unknown as { resolve: (s: string) => string }).resolve = (s) =>
      s.replace('${page.elements.titel.value}', 'Marketing');
    aktuellerKontext = ctx;
    const { default: ButtonElement } = await import('../features/elements/button/ButtonElement.js');
    const element = {
      id: 3,
      element_type: 'button',
      ref_name: 'loeschen',
      config: {
        label: 'Löschen',
        action: { type: 'emit_event', eventName: 'weg' },
        confirm: { title: '„${page.elements.titel.value}" löschen?', text: 'In den Papierkorb.' },
      },
    };
    const host = zeige(<ButtonElement element={element as never} initialData={[]} appId={1} pageId={1} />);
    act(() => (host.querySelector('button') as HTMLButtonElement).click());
    expect(document.body.textContent).toContain('„Marketing" löschen?');
  });
});

describe('Formatter', () => {
  const fctx = { locale: 'de-DE', row: { terms: ['rechnung'] }, rowIndex: 0 };

  it('highlight markiert Begriffe ohne HTML zu erzeugen', () => {
    const host = zeige(<p>{highlightTerms('Die Rechnungsnummer <b>', ['rechnung'])}</p>);
    expect(host.querySelector('mark')?.textContent).toBe('Rechnung');
    expect(host.querySelector('b')).toBeNull();
    expect(host.textContent).toBe('Die Rechnungsnummer <b>');
  });

  it('highlight liest die Begriffe aus termsField', () => {
    const host = zeige(
      <p>
        {formatCell('neue Rechnung', { type: 'highlight', params: { termsField: 'terms' } }, fctx)}
      </p>
    );
    expect(host.querySelector('mark')?.textContent).toBe('Rechnung');
  });

  it('badge zeigt für eine Liste eine Plakette je Eintrag', () => {
    const host = zeige(
      <p>
        {formatCell(
          ['fulltext', 'vector'],
          { type: 'badge', params: { labels: { fulltext: 'Wortlaut', vector: 'Bedeutung' } } },
          fctx
        )}
      </p>
    );
    expect([...host.querySelectorAll('span span span')].map((e) => e.textContent)).toEqual([
      'Wortlaut',
      'Bedeutung',
    ]);
  });
});
