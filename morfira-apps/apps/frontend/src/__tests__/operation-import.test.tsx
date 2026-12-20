import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * “Aus API-Beschreibung übernehmen” (import from API description) (ADR 0444): address → index on the server → search → hit →
 * proposal with gaps → into the editor. The description never travels through the browser: The interface
 * only sends an address or file and gets hits and a proposal back.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
class ApiClientError extends Error {
  constructor(
    readonly code: string,
    readonly details: unknown,
    readonly status: number
  ) {
    super(code);
  }
}
const postMock = vi.fn();
const postFileMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, postFile: postFileMock, get: vi.fn() },
  ApiClientError,
}));

const { default: OperationImport } =
  await import('../features/admin/connector-operations/OperationImport.js');

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

const warte = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)));
function setze(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const knopf = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll('button')].find((b) => b.textContent === text)!;

function render(onUebernehmen = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(OperationImport, { connectorId: 11, onUebernehmen })));
  act(() => knopf(container, 'connectorOps.import.open').click());
  return { c: container, onUebernehmen };
}

describe('OperationImport', () => {
  it('Adresse → Suche → Treffer → Vorschlag → in den Editor', async () => {
    postMock.mockImplementation(async (path: string, body: Record<string, unknown>) => {
      if (path === '/api/admin/openapi-index')
        return {
          data: {
            id: 'i1',
            quelle: 'x',
            kopf: { title: 'Jira', operationen: 630, format: '3.0.1', veraltet: 0 },
          },
        };
      if (path.endsWith('/search'))
        return {
          data: {
            treffer: [
              {
                method: 'POST',
                path: '/rest/api/3/issue',
                operationId: 'createIssue',
                summary: 'Create issue',
              },
            ],
          },
        };
      if (path.endsWith('/proposal'))
        return {
          data: {
            operation: {
              key: 'create_issue',
              label: 'Create issue',
              effect: 'write',
              method: body['method'],
              path: body['path'],
              params: [],
            },
            valid: true,
            issues: [],
            gaps: [{ code: 'effectProposed', teile: { effect: 'write', method: 'POST' } }],
          },
        };
      throw new Error(path);
    });
    const { c, onUebernehmen } = render();
    setze(
      c.querySelector<HTMLInputElement>('[aria-label="connectorOps.import.url"]')!,
      'https://x/openapi.json'
    );
    act(() => knopf(c, 'connectorOps.import.load').click());
    await warte();
    expect(postMock).toHaveBeenCalledWith(
      '/api/admin/openapi-index',
      { url: 'https://x/openapi.json', connectorId: 11 },
      expect.any(AbortSignal)
    );
    act(() => knopf(c, 'connectorOps.import.searchButton').click());
    await warte();
    const treffer = c.querySelector(
      '[data-testid="op-import-treffer"] button'
    ) as HTMLButtonElement;
    expect(treffer.textContent).toContain('POST /rest/api/3/issue');
    act(() => treffer.click());
    await warte();
    expect(c.querySelector('[data-testid="op-import-vorschlag"]')?.textContent).toContain(
      'connectorOps.import.gap.effectProposed'
    );
    act(() =>
      (c.querySelector('[data-testid="op-import-uebernehmen"]') as HTMLButtonElement).click()
    );
    expect(onUebernehmen).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'create_issue', effect: 'write' })
    );
  });

  it('eine Datei geht als rohe Bytes (nicht als JSON) an den Server', async () => {
    postFileMock.mockResolvedValue({
      data: { id: 'i2', quelle: 'Datei', kopf: { operationen: 3, format: '3.0.0', veraltet: 0 } },
    });
    const { c } = render();
    const input = c.querySelector<HTMLInputElement>('input[type="file"]')!;
    const datei = new File(['{"openapi":"3.0.0"}'], 'spec.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [datei] });
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await warte();
    const [pfad, blob] = postFileMock.mock.calls[0] as [string, Blob];
    expect(pfad).toBe('/api/admin/openapi-index/upload?filename=spec.json');
    expect(blob.type).toBe('application/octet-stream');
  });

  it('eine zu große Beschreibung nennt den Grund', async () => {
    postMock.mockRejectedValue(
      new ApiClientError('API_DESCRIPTION_REJECTED', { grund: 'too_large' }, 400)
    );
    const { c } = render();
    setze(
      c.querySelector<HTMLInputElement>('[aria-label="connectorOps.import.url"]')!,
      'https://x/graph.yaml'
    );
    act(() => knopf(c, 'connectorOps.import.load').click());
    await warte();
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(
      'connectorOps.import.reason.too_large'
    );
  });

  it('ein hängender Abruf lässt sich abbrechen — die Anfrage wird geschlossen, ohne Fehler (Abnahme)', async () => {
    let signal: AbortSignal | undefined;
    postMock.mockImplementation(
      (_p: string, _b: unknown, s: AbortSignal) =>
        new Promise((_r, reject) => {
          signal = s;
          s.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })
    );
    const { c } = render();
    setze(
      c.querySelector<HTMLInputElement>('[aria-label="connectorOps.import.url"]')!,
      'https://x/haengt.json'
    );
    act(() => knopf(c, 'connectorOps.import.load').click());
    await warte();
    expect(c.textContent).toContain('connectorOps.import.loading');
    act(() =>
      c.querySelector<HTMLButtonElement>('[data-testid="beschreibung-abbrechen"]')!.click()
    );
    await warte();
    expect(signal?.aborted).toBe(true);
    expect(c.textContent).not.toContain('connectorOps.import.loading');
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('Abnahme A-M6: der Index bleibt, mehrere auf einmal, ehrlich bei „nicht mehr vorhanden“', () => {
  const kopf = { title: 'Jira', operationen: 630, format: '3.0.1', veraltet: 0 };
  const treffer = [
    { method: 'POST', path: '/rest/api/3/issue', operationId: 'createIssue' },
    { method: 'GET', path: '/rest/api/3/issue/{id}', operationId: 'getIssue' },
  ];
  function server(ablauf = false) {
    postMock.mockImplementation(async (path: string, body: Record<string, unknown>) => {
      if (path === '/api/admin/openapi-index') return { data: { id: 'i1', quelle: 'x', kopf } };
      if (path.endsWith('/search')) {
        if (ablauf) throw new ApiClientError('API_DESCRIPTION_REJECTED', { grund: 'expired' }, 404);
        return { data: { treffer } };
      }
      if (path.endsWith('/proposal'))
        return {
          data: {
            operation: {
              key: String(body['path']).includes('{id}') ? 'get_issue' : 'create_issue',
              label: 'x',
              effect: 'read',
              method: body['method'],
              path: body['path'],
              params: [],
            },
            valid: !String(body['path']).includes('{id}'),
            issues: [],
            gaps: [],
          },
        };
      throw new Error(path);
    });
  }
  function renderMit(onMehrere = vi.fn(), onUebernehmen = vi.fn()) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(OperationImport, {
          connectorId: 11,
          baseUrl: 'https://kc/admin/realms/abn',
          onUebernehmen,
          onMehrere,
        })
      )
    );
    act(() => knopf(container, 'connectorOps.import.open').click());
    return { c: container, onMehrere, onUebernehmen };
  }
  async function laden(c: HTMLElement) {
    setze(
      c.querySelector<HTMLInputElement>('[aria-label="connectorOps.import.url"]')!,
      'https://x/o.json'
    );
    act(() => knopf(c, 'connectorOps.import.load').click());
    await warte();
    act(() => knopf(c, 'connectorOps.import.searchButton').click());
    await warte();
  }

  it('nach dem Übernehmen bleibt der Index — weitere lassen sich wählen; der Vorschlag kennt die Basis', async () => {
    server();
    const { c, onUebernehmen } = renderMit();
    await laden(c);
    act(() =>
      (c.querySelector('[data-testid="op-import-treffer"] li button') as HTMLButtonElement).click()
    );
    await warte();
    expect(postMock).toHaveBeenCalledWith('/api/admin/openapi-index/i1/proposal', {
      method: 'POST',
      path: '/rest/api/3/issue',
      baseUrl: 'https://kc/admin/realms/abn',
    });
    act(() =>
      (c.querySelector('[data-testid="op-import-uebernehmen"]') as HTMLButtonElement).click()
    );
    expect(onUebernehmen).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[data-testid="op-import-treffer"]')).not.toBeNull();
  });

  it('mehrere ankreuzen: gültige an die Liste, ungültige benannt', async () => {
    server();
    const { c, onMehrere } = renderMit();
    await laden(c);
    for (const box of c.querySelectorAll<HTMLInputElement>(
      '[data-testid="op-import-treffer"] input[type="checkbox"]'
    ))
      act(() => box.click());
    act(() => (c.querySelector('[data-testid="op-import-mehrere"]') as HTMLButtonElement).click());
    await warte();
    await warte();
    expect(onMehrere).toHaveBeenCalledWith([expect.objectContaining({ key: 'create_issue' })]);
    expect(c.querySelector('[data-testid="op-import-ergebnis"]')?.textContent).toContain(
      'connectorOps.import.invalidMany'
    );
  });

  it('die Auswahl überlebt eine neue Suche — Ankreuzen über mehrere Suchen (Abnahme, zweite Runde)', async () => {
    server();
    const { c, onMehrere } = renderMit();
    await laden(c);
    const boxen = () =>
      c.querySelectorAll<HTMLInputElement>(
        '[data-testid="op-import-treffer"] input[type="checkbox"]'
      );
    act(() => boxen()[0]!.click());
    // A second search (same hits in the mock): the first choice stays ticked.
    act(() => knopf(c, 'connectorOps.import.searchButton').click());
    await warte();
    expect(boxen()[0]!.checked).toBe(true);
    act(() => (c.querySelector('[data-testid="op-import-mehrere"]') as HTMLButtonElement).click());
    await warte();
    await warte();
    expect(onMehrere).toHaveBeenCalledWith([expect.objectContaining({ key: 'create_issue' })]);
  });

  it('ist der Index am Server weg, verschwinden Index und Treffer — mit ehrlicher Meldung', async () => {
    server(true);
    const { c } = renderMit();
    setze(
      c.querySelector<HTMLInputElement>('[aria-label="connectorOps.import.url"]')!,
      'https://x/o.json'
    );
    act(() => knopf(c, 'connectorOps.import.load').click());
    await warte();
    act(() => knopf(c, 'connectorOps.import.searchButton').click());
    await warte();
    expect(c.querySelector('[data-testid="op-import-treffer"]')).toBeNull();
    expect(c.querySelector('[data-testid="op-import-kopf"]')).toBeNull();
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(
      'connectorOps.import.reason.expired'
    );
  });
});
