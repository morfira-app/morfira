import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * “Aus Vorlage” (from template; ADR 0447): factory selection with search and visible test bench, placeholders with
 * preview from the server, creating only when everything fits — and then switched off (the server creates,
 * the UI sends only the identifier or file and values).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock },
  ApiClientError: class extends Error {},
}));

const { VorlagenDialog, ExportDialog } =
  await import('../features/admin/connector-vorlagen/VorlagenDialog.js');

const KOPF = (key: string, title: string, tags: string[]) => ({
  key,
  title,
  summary: `${title} kurz`,
  tags,
  stand: '2026-11-13',
  verification: { status: 'unverified', note: 'Ungeprüft gegen den Dienst' },
  sources: [],
  setup: ['Token anlegen'],
  limits: ['Kein Anhang'],
  placeholders: [
    { key: 'site', label: 'Jira-Site', kind: 'text', format: 'dns-label', example: 'meinefirma' },
    { key: 'api_token', label: 'Token', kind: 'secret', example: 'JIRA_API_TOKEN' },
  ],
  authVariants: [],
  operationCount: 12,
});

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
const warte = (ms = 0) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
function setze(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const q = <T extends Element>(sel: string) => container.querySelector<T>(sel);

function render(onCreated = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(VorlagenDialog, { connectors: [], onCreated, onClose: vi.fn() })
      )
    )
  );
  return onCreated;
}

describe('VorlagenDialog', () => {
  it('Suche, Prüfstand sichtbar, Werte → Vorschau → ausgeschaltet anlegen', async () => {
    getMock.mockImplementation(async (pfad: string) =>
      pfad.endsWith('/secrets')
        ? { data: [{ key: 'JIRA_API_TOKEN' }, { key: 'ANDERES' }] }
        : {
            data: [
              KOPF('jira-cloud', 'Jira Cloud', ['jira']),
              KOPF('microsoft-graph', 'Microsoft Graph', ['mail']),
            ],
          }
    );
    postMock.mockImplementation(async (pfad: string, body: { values?: Record<string, string> }) => {
      if (pfad.endsWith('/preview')) {
        const ok = !!body.values?.['site'] && !!body.values?.['api_token'];
        return {
          data: {
            herkunft: 'werk',
            template: KOPF('jira-cloud', 'Jira Cloud', ['jira']),
            fill: {
              ok,
              name: 'Jira Cloud',
              needed: ['site', 'api_token'],
              missing: ok ? [] : ['site', 'api_token'],
              befunde: [],
            },
            connector: {
              target: ok
                ? 'https://meinefirma.atlassian.net/rest/api/3'
                : 'https://{{site}}.atlassian.net/rest/api/3',
              privateHosts: [],
              usesInstanceSecret: false,
              operations: [
                {
                  key: 'vorgang_anlegen',
                  label: 'Vorgang anlegen',
                  effect: 'write',
                  method: 'POST',
                  path: '/issue',
                  params: [],
                },
              ],
            },
            reasons: ['operations'],
            nameTaken: false,
          },
        };
      }
      return { data: { id: 5, name: 'Jira Cloud' } };
    });
    const onCreated = render();
    await warte(20);
    await warte(20);
    expect(container.querySelectorAll('[data-testid="vorlage-ungeprueft"]').length).toBe(2);
    setze(q<HTMLInputElement>('[data-testid="vorlagen-suche"]')!, 'mail');
    expect(q('[data-testid="vorlage-jira-cloud"]')).toBeNull();
    setze(q<HTMLInputElement>('[data-testid="vorlagen-suche"]')!, 'jira');
    act(() => q<HTMLButtonElement>('[data-testid="vorlage-jira-cloud"]')!.click());
    await warte(300);
    await warte(20);
    await warte(20);
    const anlegen = q<HTMLButtonElement>('[data-testid="vorlage-anlegen"]')!;
    expect(anlegen.disabled).toBe(true);
    expect(q('[data-testid="vorlage-vorschau"]')!.textContent).toContain('POST /issue');
    setze(q<HTMLInputElement>('[data-testid="vorlage-wert-site"]')!, 'meinefirma');
    // A secret is chosen from the existing ones, not typed in (K4).
    const wahl = q<HTMLSelectElement>('[data-testid="vorlage-wert-api_token"]')!;
    expect(wahl.tagName).toBe('SELECT');
    expect([...wahl.options].map((o) => o.value)).toEqual(['', 'JIRA_API_TOKEN', 'ANDERES']);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
      wahl,
      'JIRA_API_TOKEN'
    );
    act(() => {
      wahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await warte(300);
    await warte(20);
    await warte(20);
    expect(q('[data-testid="vorlage-vorschau"]')!.textContent).toContain(
      'meinefirma.atlassian.net'
    );
    expect(q<HTMLButtonElement>('[data-testid="vorlage-anlegen"]')!.disabled).toBe(false);
    act(() => q<HTMLButtonElement>('[data-testid="vorlage-anlegen"]')!.click());
    await warte(20);
    const anlage = postMock.mock.calls.find(([p]) => String(p).endsWith('/from-template'))!;
    expect(anlage[0]).toBe('/api/admin/global/http-connectors/from-template');
    expect(anlage[1]).toEqual({
      werk: 'jira-cloud',
      values: { site: 'meinefirma', api_token: 'JIRA_API_TOKEN' },
    });
    expect(onCreated).toHaveBeenCalledWith({ id: 5, name: 'Jira Cloud' });
  });

  it('eine Datei: deutlich fremd, ihr „geprüft“ nur als Angabe der Datei, ohne grünes Abzeichen (K2)', async () => {
    getMock.mockImplementation(async (pfad: string) =>
      pfad.endsWith('/secrets') ? { data: [] } : { data: [] }
    );
    const fremd = {
      ...KOPF('jira-cloud', 'Jira offiziell', ['jira']),
      verification: { status: 'verified', on: '2026-11-12', against: 'Jira Cloud' },
    };
    postMock.mockImplementation(async () => ({
      data: {
        herkunft: 'fremd',
        template: fremd,
        fill: { ok: false, name: 'Jira', needed: [], missing: ['site'], befunde: [] },
        connector: {
          target: 'https://{{site}}.example.org',
          privateHosts: [],
          usesInstanceSecret: false,
        },
        reasons: ['operations'],
        nameTaken: false,
      },
    }));
    render();
    await warte(20);
    const datei = q<HTMLInputElement>('[data-testid="vorlage-datei"]')!;
    const file = new File([JSON.stringify({ format: 'morfira-connector-template' })], 'x.json', {
      type: 'application/json',
    });
    Object.defineProperty(datei, 'files', { value: [file] });
    act(() => {
      datei.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await warte(50);
    await warte(300);
    await warte(20);
    expect(q('[data-testid="vorlage-herkunft"]')!.textContent).toContain(
      'connectorTemplates.origin.fremd'
    );
    expect(q('[data-testid="vorlage-pruefstand-datei"]')).not.toBeNull();
    expect(container.textContent).not.toContain('connectorTemplates.verified');
  });
});

describe('ExportDialog', () => {
  it('zeigt vor dem Herunterladen, was ersetzt, gestrichen und zu prüfen ist (B2)', async () => {
    getMock.mockResolvedValue({
      data: {
        template: { key: 'graph' },
        hinweise: [
          { art: 'ersetzt', feld: 'auth.clientSecretRef', grund: 'secret' },
          { art: 'gestrichen', feld: 'defaultHeaders.X-Api-Key', grund: 'header' },
          { art: 'pruefen', feld: 'baseUrl', grund: 'path', wert: '/v1.0' },
        ],
        befunde: [],
      },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(ExportDialog, { id: 9, name: 'Graph', onClose: vi.fn() })
        )
      )
    );
    await warte(20);
    await warte(20);
    expect(q('[data-testid="export-pruefen"]')!.textContent).toContain('/v1.0');
    expect(q('[data-testid="export-gestrichen"]')!.textContent).toContain('X-Api-Key');
    expect(q('[data-testid="export-ersetzt"]')!.textContent).toContain('auth.clientSecretRef');
    expect(q<HTMLButtonElement>('[data-testid="export-herunterladen"]')!.disabled).toBe(false);
  });
});

describe('Abruf im Takt: Empfehlung der Operation (K7)', () => {
  it('wird zu den Feldern des Auslösers', async () => {
    const { standAusEmpfehlung } =
      await import('../features/admin/workflow-abfrage/AbfrageAusloeser.js');
    expect(
      standAusEmpfehlung({
        kind: 'timestamp',
        field: 'fields.updated',
        param: 'seit_ms',
        idField: 'key',
        overlapSeconds: 600,
        timeZone: 'Europe/Berlin',
      })
    ).toMatchObject({ kind: 'timestamp', param: 'seit_ms', idField: 'key', overlapSeconds: '600' });
    expect(standAusEmpfehlung({ kind: 'delta', deltaPath: '@odata.deltaLink' })).toEqual({
      kind: 'delta',
      deltaPath: '@odata.deltaLink',
      deltaParam: '',
    });
  });
});

describe('Bauform der Dialoge (Schlussrunde N1)', () => {
  it('kein zentrierender Scroll-Container um einen hohen Dialog: Hülle scrollt nicht, Kopf und Fuß stehen fest', async () => {
    const m = await import('../features/admin/connector-vorlagen/VorlagenDialog.js');
    // The shell centers but does not scroll — otherwise the top edge of a tall dialog would lie in the negative.
    expect(m.HUELLE).toMatch(/fixed inset-0/);
    expect(m.HUELLE).not.toMatch(/overflow-(y-)?(auto|scroll)/);
    // The dialog is at most as tall as the window and one column …
    expect(m.DIALOG).toMatch(/max-h-\[calc\(100dvh/);
    expect(m.DIALOG).toMatch(/flex-col/);
    // … header and footer do not shrink, only the content scrolls.
    expect(m.KOPF).toMatch(/shrink-0/);
    expect(m.FUSS).toMatch(/shrink-0/);
    expect(m.INHALT).toMatch(/overflow-y-auto/);
    expect(m.INHALT).toMatch(/min-h-0/);
    // No place in the file rebuilds the old shell (fixed inset-0 … overflow-y-auto).
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const quelle = readFileSync(
      join(process.cwd(), 'src/features/admin/connector-vorlagen/VorlagenDialog.tsx'),
      'utf8'
    );
    expect(quelle).not.toMatch(/fixed inset-0[^'"`]*overflow-y-auto/);
  });

  it('Titel, Prüfstand und Herkunft stehen im festen Kopf, nicht im scrollenden Inhalt', async () => {
    getMock.mockImplementation(async () => ({ data: [] }));
    postMock.mockImplementation(async () => ({
      data: {
        herkunft: 'fremd',
        template: KOPF('jira-cloud', 'Jira aus Datei', ['jira']),
        fill: { ok: false, name: 'Jira', needed: [], missing: [], befunde: [] },
        connector: { target: 'x', privateHosts: [], usesInstanceSecret: false },
        reasons: [],
        nameTaken: false,
      },
    }));
    render();
    await warte(20);
    const datei = q<HTMLInputElement>('[data-testid="vorlage-datei"]')!;
    Object.defineProperty(datei, 'files', {
      value: [new File(['{"format":"morfira-connector-template"}'], 'x.json')],
    });
    act(() => {
      datei.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await warte(50);
    await warte(300);
    await warte(20);
    const kopf = q('[data-testid="vorlagen-kopf"]')!;
    expect(kopf.textContent).toContain('Jira aus Datei');
    expect(kopf.querySelector('[data-testid="vorlage-herkunft"]')).not.toBeNull();
    expect(kopf.querySelector('[data-testid="vorlage-pruefstand-datei"]')).not.toBeNull();
    expect(kopf.textContent).toContain('connectorTemplates.back');
    expect(
      q('[data-testid="vorlagen-fuss"]')!.querySelector('[data-testid="vorlage-anlegen"]')
    ).not.toBeNull();
  });
});
